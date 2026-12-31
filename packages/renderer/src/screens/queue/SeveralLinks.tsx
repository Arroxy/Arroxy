// Several links: the button that opens it, and its composer in the side
// pane, where a person pastes or types any text, or opens or drops files of
// links, sees the links found grouped by the site that claims each, ticks
// what to look up, and looks the ticked ones up as one paste. The links no
// known site claims start unticked, as the core marks them; a link you
// have, or one already in Downloads, says so, as a pasted link does. The lines
// with no link are names to search for (SeveralNames.tsx).
// Nothing is looked up before Look up; until then the draft is the
// window's own.
import { type DragEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronRight, ClipboardList, FileUp, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { Hinted } from "@/components/hint";
import { Shortcut } from "@/components/shortcut";
import { Pane } from "@/components/pane";
import { type Plan, type PlanPayload, useSearches, useStore } from "@/store";
import { oneAtATime } from "@/view/oneAtATime";
import { type Verdict, VerdictNote } from "@/screens/queue/PasteRow";
import { NAMES_AT_ONCE, type PastedName } from "@arroxy/client/pasted-names";
import { SeveralNames, useNameSearches } from "@/screens/queue/SeveralNames";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import {
  foundIn,
  isProtected,
  groupsOf,
  isHad,
  readFiles,
  otherSites,
  type SeveralDraft,
  type SeveralFile,
  type SitePlans,
  tickedLinks,
  tickedNames,
  tickedOf,
  turn,
  unsorted,
  withFiles,
} from "@/view/several";

type InputPlan = NonNullable<Plan["inputs"]>[number];

const LACKS = {
  columns: "several.fileColumns",
  unpacking: "several.filePacked",
  saving: "several.fileSaving",
} as const;
/** Where a person saves a Spotify playlist as a file. */
const EXPORTIFY = "https://github.com/watsonbox/exportify";

/**
 * The bar's Several links, pressed while its composer is open. One small
 * component, so the bar can give it another place without the composer
 * changing.
 */
export function SeveralLinksButton({
  pressed,
  disabled,
  onClick,
}: {
  pressed: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  const x = useText();
  return (
    <Hinted
      hint={x.t(useSearches() ? "several.buttonHint" : "several.links.buttonHint")}
      render={
        <Button
          size="sm"
          variant="ghost"
          aria-pressed={pressed}
          className={cn(pressed && "bg-muted")}
          disabled={disabled}
          onClick={onClick}
        />
      }
    >
      <ClipboardList aria-hidden />
      <span className="@max-xl/paste:sr-only">{x.t("several.button")}</span>
    </Hinted>
  );
}

// What the light plan said of each link this window asked about, kept for
// the window's life: a link's site is the same whichever text it came in,
// so a draft growing a link at a time asks only about the new ones.
const known = new Map<string, InputPlan>();
// What a new add of each link would repeat, as the core last said, and the
// generation it was asked at: one more each time the window opens and each
// time a task joins Downloads or ends, either of which may change it, so a
// link asked at an older generation is asked again.
const verdicts = new Map<string, Verdict>();
const askedAt = new Map<string, number>();
let generation = 0;
const keep = (a: Plan, at: number) => {
  for (const ip of a.inputs ?? [])
    if (ip.input._tag === "link") {
      known.set(ip.input.url, ip);
      askedAt.set(ip.input.url, at);
      if (ip.verdict) verdicts.set(ip.input.url, ip.verdict);
      else verdicts.delete(ip.input.url);
    }
};
const lightOf = (links: ReadonlyArray<string>) =>
  ({
    of: { _tag: "links", inputs: links.map((url) => ({ _tag: "link" as const, url })) },
    light: true,
  }) as PlanPayload;

/**
 * The light plan's answer for each of `links`, asking the core only about
 * those it hasn't answered for, and again, one question at a time, about
 * those it answered for at an older generation; and whether the last first ask failed, with
 * a way to ask again.
 */
export function useSitePlans(links: ReadonlyArray<string>): {
  plans: SitePlans;
  verdicts: ReadonlyMap<string, Verdict>;
  failed: boolean;
  retry: () => void;
} {
  const s = useStore();
  const [, setAnswered] = useState(0);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const asked = useRef(new Set<string>());
  // The tasks Downloads holds unended, by id, once all are read.
  const queue = JSON.stringify(
    (s.downloadsComing ? [] : s.tasks).flatMap((t) =>
      t.state._tag === "queued" || t.state._tag === "active" ? [t.ref.id] : [],
    ),
  );
  const [gen, setGen] = useState(-1);
  useEffect(() => {
    generation += 1;
    setGen(generation);
  }, [queue]);
  const missing = links.filter((l) => !known.has(l) && !asked.current.has(l));
  const key = missing.join("\n");
  useEffect(() => {
    if (!missing.length) return;
    for (const l of missing) asked.current.add(l);
    const at = generation;
    s.plan(lightOf(missing)).then(
      (a) => {
        keep(a, at);
        for (const l of missing) asked.current.delete(l);
        setFailed(false);
        setAnswered((n) => n + 1);
      },
      () => {
        for (const l of missing) asked.current.delete(l);
        setFailed(true);
      },
    );
    // `s` changes with every record; the ask depends on the links alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tries]);
  // An answer asked at an older generation is asked again, one that came
  // back after the queue changed included; a failed one waits for the next.
  const stale = gen < 0 ? [] : links.filter((l) => known.has(l) && askedAt.get(l) !== gen);
  const staleKey = stale.length ? JSON.stringify([gen, stale]) : "";
  const [askAgain] = useState(oneAtATime);
  useEffect(() => {
    if (!stale.length) return;
    let live = true;
    askAgain(async () => {
      if (!live) return;
      const at = generation;
      const a = await s.plan(lightOf(stale));
      if (!live) return;
      keep(a, at);
      setAnswered((n) => n + 1);
    });
    return () => {
      live = false;
    };
    // `s` changes with every record; the ask depends on the links and the generation alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staleKey]);
  return {
    plans: known,
    verdicts,
    failed,
    retry: () => {
      setFailed(false);
      setTries((n) => n + 1);
    },
  };
}

/** How a playlist on Spotify becomes a file of names; one line, its link inside it wherever a language puts it. */
function FromSpotify() {
  const x = useText();
  return (
    <p className="-mt-1 text-xs text-muted-foreground">
      {x
        .t("several.fromSpotify", { exportify: "<exportify>" })
        .split(/(<exportify>)/)
        .map((part, i) =>
          part === "<exportify>" ? (
            <a
              key={i}
              className="rounded-sm underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
              href={EXPORTIFY}
              target="_blank"
              rel="noreferrer"
              title={EXPORTIFY}
            >
              Exportify
            </a>
          ) : (
            part
          ),
        )}
    </p>
  );
}

/** The names a Look up sends, the search they go to where the window knows it, and those left for the next one. */
export type SeveralAsk = {
  readonly names: ReadonlyArray<PastedName>;
  readonly rest: ReadonlyArray<PastedName>;
  readonly on: string | undefined;
};

/**
 * The composer, drawn into the side pane. `waiting`: how many links the
 * paste waiting in the bar holds, which Look up replaces. `onLookUp` looks
 * the ticked links and names up as one paste, leaving the names past what one look-up takes, and owns the draft and the pane from
 * then on (`useAddFlow`'s `lookUpSeveral`). `looking`: a look-up is on its way,
 * this composer's or an earlier one's, so Look up waits.
 */
export function SeveralLinksPane({
  draft,
  setDraft,
  waiting,
  waitingNames,
  looking,
  caret,
  onCaret,
  onLookUp,
  onClose,
  show,
}: {
  draft: SeveralDraft;
  setDraft: (d: SeveralDraft) => void;
  waiting: number;
  /** Whether names are among them. */
  waitingNames: boolean;
  looking: boolean;
  /** Where the box takes the caret, with focus, when text moved here from the link box; `onCaret` once it has. */
  caret: number | undefined;
  onCaret: () => void;
  onLookUp: (links: ReadonlyArray<string>, names: SeveralAsk) => Promise<void>;
  onClose: () => void;
  /** Opens a task in Downloads, as a verdict's Show does. */
  show: (task: string) => void;
}) {
  const x = useText();
  const searching = useSearches();
  const found = useMemo(() => foundIn(draft, searching), [draft, searching]);
  const searches = useNameSearches(found.names.length > 0);
  const { plans, verdicts, failed, retry } = useSitePlans(found.links);
  const had = found.links.filter((l) => verdicts.get(l)?._tag === "had").length;
  const inDownloads = found.links.filter((l) =>
    ["in_downloads", "continues"].includes(verdicts.get(l)?._tag ?? ""),
  ).length;
  const groups = groupsOf(draft, found.links, plans);
  // Said once for all of a music service's links.
  const protectedLinks = found.links.flatMap((l) => {
    const ip = plans.get(l);
    return ip !== undefined && isProtected(ip) ? [ip] : [];
  });
  const locked = protectedLinks[0]?.ignored;
  const sorting = unsorted(found.links, plans);
  const ticked = tickedLinks(draft, found.links, plans);
  const asked = tickedNames(draft, found);
  const sends = ticked.length + asked.names.length;
  const left = found.links.length - protectedLinks.length - sorting - ticked.length;
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const box = useRef<HTMLTextAreaElement>(null);
  const keys = useId();
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => box.current?.focus(), []);
  useEffect(() => {
    if (caret === undefined) return;
    box.current?.focus();
    box.current?.setSelectionRange(caret, caret);
    onCaret();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per move
  }, [caret]);
  const draftNow = useRef(draft);
  draftNow.current = draft;
  // The draft as it is once a file has been read, whatever was typed meanwhile.
  const addFiles = async (files: ReadonlyArray<File>) => {
    const read = await readFiles(files, searching);
    setDraft(withFiles(draftNow.current, read));
  };
  const onDrop = (e: DragEvent) => {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    void addFiles([...e.dataTransfer.files]);
  };
  const fileText = (f: SeveralFile) =>
    f.names?.length
      ? x.t("several.fileNames", { name: f.list ?? f.name, count: f.names.length })
      : f.lacks !== undefined
        ? x.t(LACKS[f.lacks], { name: f.name })
        : x.t(f.unread ? "several.fileUnread" : "several.file", {
            name: f.name,
            count: f.links.length,
          });
  const lookUp = () => onLookUp(ticked, { ...asked, on: searches?.on });
  const canLookUp = sends > 0 && sorting === 0 && !looking;
  const fromFiles = found.links.length - found.typed;
  const summary = x.joined([
    x.t("several.found", { count: found.links.length }),
    ...(draft.files.length
      ? [
          x.t("several.from", {
            typed: found.typed,
            files: fromFiles,
            fileCount: draft.files.length,
          }),
        ]
      : []),
    ...(had ? [x.t("several.had", { count: had })] : []),
    ...(inDownloads ? [x.t("several.inDownloads", { count: inDownloads })] : []),
  ]);
  // Every link is one you have, so Look up waits for a tick.
  const nothingNew =
    found.links.length > 0 &&
    sends === 0 &&
    found.links.every((l) => plans.has(l) && isHad(plans.get(l)!));
  const note =
    !found.links.length && !found.names.length
      ? x.t("several.empty")
      : x.joined([
          ...(nothingNew ? [x.t("pastePane.nothingNew")] : []),
          ...(left > 0 && !nothingNew ? [x.t("several.left", { count: left })] : []),
          ...(asked.rest.length
            ? [x.t("several.namesRest", { most: NAMES_AT_ONCE, count: asked.rest.length })]
            : []),
          ...(waiting > 0
            ? [x.t(waitingNames ? "several.replacesNames" : "several.replaces", { count: waiting })]
            : []),
        ]) || undefined;
  return (
    <Pane
      title={x.t(searching ? "several.title" : "several.links.title")}
      context={x.t("several.context")}
      closeLabel={x.t("several.close")}
      onClose={onClose}
      note={note}
      actions={
        <Button size="sm" disabled={!canLookUp} onClick={() => void lookUp()}>
          {looking ? <Spinner aria-hidden /> : <Search aria-hidden />}
          {asked.names.length === 0
            ? x.t("several.lookUp", { count: sends })
            : ticked.length === 0
              ? x.t("several.lookUpNames", { count: sends })
              : x.t("several.lookUpAll", { count: sends })}
        </Button>
      }
    >
      <div
        className="flex min-h-full flex-col gap-3 p-3 text-sm"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) e.preventDefault();
        }}
        onDrop={onDrop}
      >
        <Textarea
          ref={box}
          value={draft.text}
          onChange={(e) => setDraft({ ...draft, text: e.target.value })}
          rows={6}
          placeholder={x.t(searching ? "several.placeholder" : "several.links.placeholder")}
          aria-label={x.t(searching ? "several.box" : "several.links.box")}
          aria-describedby={keys}
          // Enter looks the links up, as the bar's box does; Shift+Enter starts a line.
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
            if (e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (canLookUp) void lookUp();
          }}
          dir="auto"
          className="max-h-64 resize-y"
        />
        <p id={keys} className="-mt-1.5 text-xs text-muted-foreground">
          {x
            .t(searching ? "several.keysHint" : "several.links.keysHint", {
              enter: "<enter>",
              shiftEnter: "<shiftEnter>",
            })
            .split(/(<enter>|<shiftEnter>)/)
            .map((part, i) =>
              part === "<enter>" ? (
                <Shortcut key={i} keys="Enter" />
              ) : part === "<shiftEnter>" ? (
                <Shortcut key={i} keys="Shift+Enter" />
              ) : (
                part
              ),
            )}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => file.current?.click()}>
            <FileUp aria-hidden />
            {x.t("several.openFile")}
          </Button>
          {draft.files.length ? (
            draft.files.map((f) => (
              <span
                key={f.name}
                className="flex items-center gap-1 rounded-md border bg-muted/50 py-0.5 ps-2 pe-0.5 text-xs"
              >
                {/* A long name never cuts off what is wrong with the file. */}
                <bdi
                  title={f.name}
                  className={
                    f.unread || f.lacks !== undefined
                      ? cn(
                          "[overflow-wrap:anywhere]",
                          // Beside a file's other lists, which were read, it is
                          // often no song list at all, as Exportify's saved albums.
                          f.from === undefined && "text-destructive",
                        )
                      : "max-w-48 truncate"
                  }
                >
                  {fileText(f)}
                </bdi>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={x.t(f.names?.length ? "several.dropNames" : "several.dropFile", {
                    name: f.name,
                  })}
                  onClick={() =>
                    setDraft({ ...draft, files: draft.files.filter((g) => g.name !== f.name) })
                  }
                >
                  <X aria-hidden />
                </Button>
              </span>
            ))
          ) : (
            <span className="text-xs text-muted-foreground">
              {x.t(searching ? "several.fileTypes" : "several.links.fileTypes")}
            </span>
          )}
          <Input
            ref={file}
            type="file"
            multiple
            accept={`${searching ? ".tsv,.json,.zip," : ""}.txt,.csv,.html,.htm,text/plain,text/csv,text/html`}
            hidden
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = "";
              if (files.length) void addFiles(files);
            }}
          />
        </div>
        {searching ? <FromSpotify /> : null}
        <div role="status" className="sr-only">
          {draft.files
            .filter((f) => f.unread || f.lacks !== undefined)
            .map((f) => (
              <p key={f.name}>{fileText(f)}</p>
            ))}
        </div>
        {found.links.length ? (
          <p role="status" className="text-xs text-muted-foreground">
            {summary}
          </p>
        ) : draft.text.trim() && !found.names.length && !found.tooLong ? (
          <p role="status" className="text-xs text-muted-foreground">
            {x.t("add.noLinks")}
          </p>
        ) : null}
        {failed ? (
          <p role="alert" className="flex items-center gap-2 text-xs text-destructive">
            {x.t("several.failed")}
            <Button size="xs" variant="outline" onClick={retry}>
              {x.t("choices.askAgain")}
            </Button>
          </p>
        ) : sorting > 0 ? (
          <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
            <Spinner aria-hidden />
            {x.t("several.sorting")}
          </p>
        ) : null}
        {groups.length ? (
          <ul
            aria-label={x.t("several.groups")}
            data-ground="box"
            className="flex flex-col divide-y rounded-lg border bg-background"
          >
            {groups.map((g) => {
              const name =
                g.key === otherSites
                  ? x.t("several.otherSites", { count: g.sites })
                  : x.name.site(g.key);
              const open = opened.has(g.key);
              return (
                <li key={g.key} className="flex flex-col">
                  <div className="flex items-center gap-2 px-3 py-2">
                    <Checkbox
                      checked={g.ticked === g.links.length}
                      indeterminate={g.ticked > 0 && g.ticked < g.links.length}
                      // It leaves the links you have unticked, as a playlist's Tick all does, so a
                      // press with all the others ticked unticks them.
                      onCheckedChange={() =>
                        setDraft(turn(draft, g.all ? g.links : g.reach, !g.all))
                      }
                      aria-label={name}
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-expanded={open}
                      className="h-auto min-w-0 flex-1 justify-start gap-1 px-1 py-0.5 text-start font-normal"
                      onClick={() => {
                        const next = new Set(opened);
                        if (open) next.delete(g.key);
                        else next.add(g.key);
                        setOpened(next);
                      }}
                    >
                      <span className="min-w-0 truncate font-medium">{name}</span>
                      <ChevronRight
                        className={cn(
                          "size-3.5 shrink-0 text-muted-foreground transition-transform",
                          open ? "rotate-90" : "rtl:-scale-x-100",
                        )}
                        aria-hidden
                      />
                      <span className="ms-auto shrink-0 text-xs text-muted-foreground tabular-nums">
                        {g.ticked === g.links.length || g.ticked === 0
                          ? x.number(g.links.length)
                          : x.t("several.someTicked", {
                              ticked: g.ticked,
                              count: g.links.length,
                            })}
                      </span>
                    </Button>
                  </div>
                  {g.key === otherSites ? (
                    <p className="ps-9 pe-3 pb-2 text-xs text-muted-foreground">
                      {x.t("several.otherNote")}
                    </p>
                  ) : null}
                  {open ? (
                    <ul aria-label={name} className="flex flex-col pb-1">
                      {g.links.map((link) => (
                        <li key={link} className="flex items-center gap-2 ps-9 pe-3 py-0.5">
                          <Checkbox
                            checked={tickedOf(draft, link, plans.get(link)!)}
                            onCheckedChange={(on) => setDraft(turn(draft, [link], on))}
                            aria-label={link}
                          />
                          <bdi dir="ltr" className="min-w-0 truncate font-mono text-xs">
                            {link}
                          </bdi>
                          {verdicts.get(link) ? (
                            <span className="ms-auto shrink-0 text-xs text-muted-foreground">
                              <VerdictNote v={verdicts.get(link)!} show={show} />
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
        {locked ? (
          <p role="status" className="text-xs text-muted-foreground">
            {x.code("ignored", locked)}
          </p>
        ) : null}
        {found.names.length ? (
          <SeveralNames draft={draft} setDraft={setDraft} found={found} searches={searches} />
        ) : null}
        {found.tooLong && (!found.links.length || found.listed.size) ? (
          <p role="status" className="text-xs text-muted-foreground">
            {x.t("several.tooLong", { count: found.tooLong })}
          </p>
        ) : null}
        <p className="text-xs text-muted-foreground">{x.t("several.nothingYet")}</p>
      </div>
    </Pane>
  );
}
