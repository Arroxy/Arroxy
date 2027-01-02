// The one window a torrent is added in, and where the files are picked of one
// that waits for it: the link or the file, what is in it, and where it goes.
// What is given is only looked at (the core's `glance`) until Download, so what
// it holds shows before anything is downloaded, and closing the window leaves
// nothing behind.
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, FileDown, Link as LinkIcon, X } from "lucide-react";
import { Hinted } from "@/components/hint";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { WorkingButton } from "@/components/working-button";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import {
  type Torrent,
  useClock,
  useStoreNow,
  useTorrentCategories,
  useTorrentNow,
  useTorrents,
} from "@/store";
import { type Unsaved, unsaved, unsavedBy, unsavedIn } from "@/view/refused";
import { SaidLines } from "@/view/said";
import { changesOf, isOn, type Picks, sizeOf } from "@/view/torrentFiles";
import { inOrder, itsTag, NONE, tagsOf } from "@/view/torrentFilters";
import { saysOf, SHARE_BACK, type Sharing } from "@/view/torrents";
import { FileList } from "./FileList";
import { useTorrentSetting } from "./FirstVisit";
import {
  backOf,
  FolderBox,
  kindOfSharing,
  kindsOfSharing,
  OneOf,
  ruleOfKind,
  USUAL,
} from "./parts";

/** What a person gives: a link's text, or a torrent file. */
export type Given = string | File;
export type Adding =
  /** `copied`: the link was on the clipboard as Add torrent was pressed. */
  | {
      readonly given?: Given;
      readonly copied?: true;
      /** Something else had Arroxy open the link: nobody is asked about it before a press. */
      readonly opened?: true;
      /** Why there is nothing to look at, such as a file the system had Arroxy open. */
      readonly why?: string;
    }
  /** One in the list whose files are still to be picked. */
  | { readonly choose: string };

/** Whether a text is a torrent's link by its looks; the core says the rest. */
export const isTorrentLink = (text: string): boolean =>
  /^\s*(?:magnet:\?|https?:\/\/[^\s?#]+\.torrent(?:[?#]\S*)?\s*$)/i.test(text);

// A message to the core holds 8 MB, and a file grows by a third on its way.
const MOST_BYTES = 5_500_000;
const inBase64 = (file: File): Promise<string> =>
  new Promise((done, failed) => {
    const r = new FileReader();
    r.onload = () => done(String(r.result).split(",")[1] ?? "");
    r.onerror = () => failed(r.error ?? new Error(file.name));
    r.readAsDataURL(file);
  });

const isTooBig = (given: Given) => typeof given !== "string" && given.size > MOST_BYTES;
/** What the core takes of what was given. */
const whatOf = async (given: Given) =>
  typeof given === "string" ? { link: given.trim() } : { file: await inBase64(given) };
type Written = Awaited<ReturnType<ReturnType<ReturnType<typeof useStoreNow>>["edit"]>>;
const madeIn = (r: Written) => (r.results[0]?.created as { readonly id?: string } | undefined)?.id;

/** Downloads all of what was given at once, as Settings has it: the torrent, or none where the core didn't take it. */
export const takeAtOnce = async (
  given: Given,
  edit: ReturnType<ReturnType<typeof useStoreNow>>["edit"],
): Promise<string | undefined> => {
  if (isTooBig(given)) return undefined;
  try {
    const r = await edit([
      { ref: { _tag: "torrent" }, patch: await whatOf(given) } as unknown as Item,
    ]);
    return unsavedIn(r) ? undefined : madeIn(r);
  } catch {
    return undefined;
  }
};

const refOf = (id: string) => ({ _tag: "torrent", id });
type Item = Parameters<ReturnType<ReturnType<typeof useStoreNow>>["edit"]>[0][number];

/** Looks at what is given, one thing at a time: what came of the last, and the way to give the next. */
function useLook(adding: Adding, onGone: () => void) {
  const now = useStoreNow();
  const x = useText();
  const [id, setId] = useState("choose" in adding ? adding.choose : undefined);
  const [asking, setAsking] = useState(false);
  const [why, setWhy] = useState<Unsaved | undefined>(
    "choose" in adding || adding.why === undefined ? undefined : { reason: adding.why },
  );
  const [whole, setWhole] = useState<Torrent>();
  // The look that shows here.  Each look ends once, and the core alone says what then goes:
  // somebody else may look at the same torrent, or have it downloaded by now.
  const ours = useRef<string>(undefined);
  const turn = useRef(0);
  const over = (was: string) =>
    void now()
      .edit([{ ref: refOf(was), patch: { glance: false } } as unknown as Item])
      .catch(() => {});
  const forget = () => {
    turn.current++;
    if (ours.current !== undefined) over(ours.current);
    ours.current = undefined;
  };
  const clear = () => {
    forget();
    setId(undefined);
    setWhole(undefined);
    setWhy(undefined);
    setAsking(false);
  };
  const last = useRef<Given>(undefined);
  const look = async (given: Given) => {
    clear();
    last.current = given;
    const mine = turn.current;
    const refused = (no: Unsaved) => {
      if (turn.current !== mine) return;
      setAsking(false);
      setWhy(no);
    };
    if (isTooBig(given)) return refused({ reason: x.t("torrents.add.tooBig") });
    setAsking(true);
    try {
      const r = await now().edit([
        {
          ref: { _tag: "torrent" },
          patch: { ...(await whatOf(given)), glance: true },
        } as unknown as Item,
      ]);
      const no = unsavedIn(r);
      if (no) return refused(no);
      const made = madeIn(r);
      if (made === undefined) return refused({ reason: x.t("torrents.add.nothing") });
      // Given something else meanwhile, or closed: nobody waits for this one.
      if (turn.current !== mine) return over(made);
      ours.current = made;
      setAsking(false);
      setId(made);
    } catch (e) {
      refused(unsavedBy(e));
    }
  };
  const followed = useTorrentNow(id);
  const t = followed ?? undefined;
  // Somebody removed it meanwhile: what was given is looked at anew, and there is nothing to choose.
  const gone = followed === null;
  useEffect(() => {
    if (!gone) return;
    if (last.current === undefined) onGone();
    else void look(last.current);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, as it goes
  }, [gone]);
  const known = t?.size !== undefined;
  useEffect(() => {
    if (id === undefined || !known) return;
    let on = true;
    void now()
      .getTorrent(id)
      .then(
        (got) => on && setWhole(got),
        (e: unknown) => on && setWhy(unsavedBy(e)),
      );
    return () => {
      on = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, as its files are known
  }, [id, known]);
  // A look at a link asks strangers what is in it, who then see the person's address.
  const first = useRef("choose" in adding || adding.opened ? undefined : adding.given);
  useEffect(() => {
    if (first.current !== undefined) void look(first.current);
    return forget;
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- as the window opens and closes
  }, []);
  return {
    t,
    whole,
    /** The core hasn't said yet what it is. */
    asking: asking || (id !== undefined && followed === undefined),
    why,
    setWhy,
    look,
    clear,
    /** It is downloaded from now on, so it stays as the window goes. */
    keep: () => void (ours.current = undefined),
  };
}

// A press this soon after the window comes in another's place, or shows another's button, was
// aimed at the one before it, in ms.
const UNSEEN = 500;

export function AddTorrent({
  adding,
  more: others,
  onClose,
  onShow,
}: {
  adding: Adding;
  /** How many more wait to be asked about after it, and the way to want none of them. */
  more?: { readonly count: number; readonly none: () => void } | undefined;
  onClose: () => void;
  /** Shows one that is in the list already. */
  onShow: (id: string) => void;
}) {
  const x = useText();
  const now = useStoreNow();
  const clock = useClock();
  const { t, whole, asking, why, setWhy, look, clear, keep } = useLook(adding, onClose);
  const chooses = "choose" in adding;
  const [text, setText] = useState(
    chooses || typeof adding.given !== "string" ? "" : adding.given.trim(),
  );
  const [fileName, setFileName] = useState(
    !chooses && adding.given instanceof File ? adding.given.name : undefined,
  );
  const usual = useTorrentSetting<Sharing>("sharing").value ?? SHARE_BACK;
  const usualFolder = useTorrentSetting<string>("folder").value ?? USUAL;
  const [folder, setFolder] = useState<string>();
  const [rule, setRule] = useState<Sharing>();
  const read = useTorrentCategories();
  const categories = inOrder(read ?? [], x.lang);
  const [pickedOne, setCategory] = useState<string>();
  // Undefined until the person picks one, and once that is removed; of none, `NONE`.
  const isThere =
    pickedOne === NONE || read === undefined || read.some((c) => c.ref.id === pickedOne);
  const category = isThere ? pickedOne : undefined;
  const tags = tagsOf(useTorrents() ?? [], x.lang);
  const [tagged, setTagged] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [picks, setPicks] = useState<Picks>(new Map());
  const [more, setMore] = useState(false);
  // As Settings has it until the person says otherwise here.
  const usually = {
    paused: useTorrentSetting<boolean>("add_paused").value === true,
    front: useTorrentSetting<boolean>("add_front").value === true,
    inOrder: false,
    endsFirst: false,
  };
  const [said, setAs] = useState<Partial<typeof usually>>({});
  const as = { ...usually, ...said };
  const field = useRef<HTMLInputElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const browse = useRef<HTMLInputElement>(null);
  const take = (given: Given) => {
    setPicks(new Map());
    setText(typeof given === "string" ? given.trim() : "");
    setFileName(typeof given === "string" ? undefined : given.name);
    void look(given);
  };
  const has = text !== "" || fileName !== undefined;
  // In the list already, and not only looked at.
  const mine = !chooses && t !== undefined && t.glance !== true ? t : undefined;
  const files = whole?.files;
  const looking = asking || (t !== undefined && files === undefined);
  const on = files?.filter((f) => isOn(f, picks)) ?? [];
  const into = categories.find((c) => c.ref.id === (category ?? t?.category?.id));
  const itsRule = into?.spec.sharing as Sharing | undefined;
  // Where it goes unless the person picks a folder, as the core has it.
  const itsFolder =
    t !== undefined && category === undefined && (chooses || t.category !== undefined)
      ? t.folder
      : ((into?.spec.folder as string | undefined) ?? usualFolder);
  const hasTag = (tag: string) => tagged.get(tag) ?? itsTag(t, tag) !== undefined;
  const go = async () => {
    if (t === undefined) return;
    const changes = files === undefined ? [] : changesOf(files, picks);
    const no = await unsaved(
      now().edit([
        {
          ref: t.ref,
          patch: {
            take: true,
            // With a category picked, the folder that shows is the one meant.
            ...(folder === undefined && category === undefined
              ? {}
              : { folder: folder ?? itsFolder }),
            ...(changes.length === 0 ? {} : { files: changes }),
            ...(rule === undefined ? {} : { sharing: rule }),
            ...(category === undefined ? {} : { category: category === NONE ? null : category }),
            ...([...tagged.values()].includes(true)
              ? { addTags: [...tagged].flatMap(([tag, is]) => (is ? [tag] : [])) }
              : {}),
            ...([...tagged.values()].includes(false)
              ? { removeTags: [...tagged].flatMap(([tag, is]) => (is ? [] : [tag])) }
              : {}),
            ...(as.inOrder ? { inOrder: true } : {}),
            ...(as.endsFirst ? { endsFirst: true } : {}),
            ...(as.front ? { line: "front" } : {}),
            // One that waited for its pick may have been paused before.
            want: as.paused ? "pause" : "go",
          },
        } as unknown as Item,
      ]),
    );
    if (no) return setWhy(no);
    keep();
    onClose();
  };
  // Typed, and not looked at yet.
  const unseen = text.trim() !== "" && t === undefined && !asking;
  const presses = `${t?.ref.id} ${unseen} ${(others?.count ?? 0) > 0}`;
  const since = useRef(performance.now());
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- as another button comes
  useLayoutEffect(() => void (since.current = performance.now()), [presses]);
  const tooSoon = () => others !== undefined && performance.now() - since.current < UNSEEN;
  const words =
    files === undefined
      ? x.t("torrents.add.goAll", { paused: as.paused })
      : x.t("torrents.add.go", {
          paused: as.paused,
          which: files.length === 1 ? "one" : on.length === files.length ? "all" : "some",
          count: x.number(on.length),
          total: x.number(files.length),
          size: x.bytes(sizeOf(on)),
        });
  const switches = [
    ["paused", false],
    ["front", false],
    ["inOrder", true],
    ["endsFirst", true],
  ] as const;
  return (
    <Dialog
      open
      onOpenChange={(open, d) => {
        if (open) return;
        // One of several goes by a press of its own, not by the last one's second or held one.
        if (tooSoon() || (others && d.event instanceof KeyboardEvent && d.event.repeat)) return;
        onClose();
      }}
    >
      <DialogContent
        className={cn(
          "flex max-h-[calc(100svh-3rem)] flex-col gap-4 overflow-hidden",
          t && !mine ? "sm:max-w-3xl" : "sm:max-w-lg",
        )}
        ref={popup}
        // What the person types on as one comes by itself goes nowhere, least of all into its link.
        {...(others ? { initialFocus: popup } : has || chooses ? {} : { initialFocus: field })}
        onDragOver={(e) => {
          if (!chooses && e.dataTransfer.types.includes("Files")) e.preventDefault();
        }}
        onDrop={(e) => {
          const [file] = e.dataTransfer.files;
          if (chooses || file === undefined) return;
          e.preventDefault();
          take(file);
        }}
      >
        <DialogHeader>
          <DialogTitle>{x.t(chooses ? "torrents.add.choose" : "torrents.add.title")}</DialogTitle>
          <DialogDescription className={cn(!("copied" in adding) && "sr-only")}>
            {x.t("copied" in adding ? "torrents.add.copied" : "torrents.add.about")}
          </DialogDescription>
        </DialogHeader>
        {/* One line that stays, so each change of it is read out. */}
        <p role="status" className="sr-only">
          {asking
            ? x.t("torrents.add.looking")
            : t === undefined || mine
              ? null
              : files === undefined
                ? x.t("torrents.finding")
                : x.joined([t.message, x.t("torrents.add.files", { count: files.length })])}
        </p>
        {chooses ? null : (
          <div className="flex flex-wrap gap-2">
            <div className="flex h-9 min-w-0 flex-[1_1_14rem] items-center gap-2 rounded-md border border-field ps-2.5 pe-1 has-[input:focus-visible]:border-ring has-[input:focus-visible]:ring-3 has-[input:focus-visible]:ring-ring/30">
              <LinkIcon
                aria-hidden
                className={cn("size-4 shrink-0", has ? "text-muted-foreground" : "text-primary")}
              />
              <Input
                ref={field}
                value={fileName ?? text}
                readOnly={fileName !== undefined}
                aria-label={x.t("torrents.add.link")}
                placeholder={x.t("torrents.add.link")}
                spellCheck={false}
                className="h-full min-h-0 flex-1 rounded-none border-0 p-0 text-sm focus-visible:ring-0 dark:bg-transparent"
                onChange={(e) => {
                  setText(e.target.value);
                  clear();
                }}
                onPaste={(e) => {
                  const got = e.clipboardData.getData("text").trim();
                  if (got === "") return;
                  e.preventDefault();
                  take(got);
                }}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || e.nativeEvent.isComposing || text.trim() === "") return;
                  e.preventDefault();
                  if (unseen && !e.repeat && !tooSoon()) take(text);
                }}
              />
              {has ? (
                <Hinted
                  hint={x.t("torrents.add.clear")}
                  render={
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={x.t("torrents.add.clear")}
                      onClick={() => {
                        setText("");
                        setFileName(undefined);
                        clear();
                        field.current?.focus();
                      }}
                    />
                  }
                >
                  <X aria-hidden />
                </Hinted>
              ) : null}
            </div>
            <Input
              ref={browse}
              type="file"
              accept=".torrent,application/x-bittorrent"
              hidden
              onChange={(e) => {
                const [file] = e.target.files ?? [];
                e.target.value = "";
                if (file) take(file);
              }}
            />
            <Button size="lg" variant="outline" onClick={() => browse.current?.click()}>
              <FileDown aria-hidden />
              {x.t("torrents.add.file")}
            </Button>
          </div>
        )}
        {why ? (
          <div role="alert" className="text-sm text-destructive [overflow-wrap:anywhere]">
            {"lines" in why ? <SaidLines lines={why.lines} /> : why.reason}
          </div>
        ) : null}
        {mine ? (
          <div className="flex flex-col gap-1 rounded-lg border p-3 text-sm">
            <p className="line-clamp-3 font-medium [overflow-wrap:anywhere]" title={mine.message}>
              {x.t("torrents.add.have", { title: mine.message })}
            </p>
            <p className="text-muted-foreground">{saysOf(x, mine, usual, clock).words}</p>
          </div>
        ) : t === undefined ? (
          asking ? (
            <p aria-hidden className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner aria-hidden />
              {x.t("torrents.add.looking")}
            </p>
          ) : why ? null : (
            <p className="text-sm text-muted-foreground">
              {x.t(unseen && "opened" in adding ? "torrents.add.openedHint" : "torrents.add.hint")}
            </p>
          )
        ) : (
          <div className="-mx-1 grid min-h-0 gap-x-6 gap-y-4 overflow-y-auto px-1 pb-1 sm:grid-cols-[minmax(0,1fr)_17rem]">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium" title={t.message}>
                {looking ? saysOf(x, t, usual, clock).words : <bdi>{t.message}</bdi>}
              </p>
              <p className="pb-3 text-xs text-muted-foreground tabular-nums">
                {files === undefined
                  ? x.t("torrents.add.goNow")
                  : x.joined([
                      x.t("torrents.add.files", { count: files.length }),
                      x.bytes(sizeOf(files)),
                    ])}
              </p>
              {files === undefined ? (
                <div className="grid h-40 place-items-center">
                  <Spinner aria-hidden />
                </div>
              ) : (
                <FileList files={files} picks={picks} onPicks={setPicks} />
              )}
            </div>
            <div className="flex min-w-0 flex-col gap-3">
              <Labelled label={x.t("torrents.add.folder")}>
                <FolderBox
                  folder={folder ?? itsFolder}
                  title={x.t("torrents.add.folder")}
                  save={async (to) => void setFolder(to)}
                  onRefused={() => {}}
                />
              </Labelled>
              {categories.length === 0 ? null : (
                <Labelled label={x.t("table.category")}>
                  <OneOf
                    label={x.t("table.category")}
                    value={into?.ref.id ?? NONE}
                    options={[
                      { key: NONE, label: x.t("torrents.narrow.none") },
                      ...categories.map((c) => ({ key: c.ref.id as string, label: c.message })),
                    ]}
                    onPick={setCategory}
                  />
                </Labelled>
              )}
              <Labelled label={x.t("torrents.ask.after")}>
                <OneOf
                  label={x.t("torrents.ask.after")}
                  value={kindOfSharing(
                    rule ?? (t.spec.sharing as Sharing | undefined) ?? itsRule ?? usual,
                  )}
                  options={kindsOfSharing.map((key) => ({
                    key,
                    label: x.t(`torrents.ask.${key}`),
                  }))}
                  onPick={(to) => setRule(ruleOfKind(to, backOf(itsRule ?? usual)))}
                />
              </Labelled>
              <div>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-expanded={more}
                  className="-ms-2"
                  onClick={() => setMore(!more)}
                >
                  <ChevronDown aria-hidden className={cn(!more && "-rotate-90 rtl:rotate-90")} />
                  {x.t("torrents.add.more")}
                </Button>
                {more && tags.length > 0 ? (
                  <Labelled label={x.t("table.tags")}>
                    <div className="flex flex-wrap gap-1.5 pb-1">
                      {tags.map((tag) => (
                        <Button
                          key={tag}
                          size="xs"
                          variant="outline"
                          aria-pressed={hasTag(tag)}
                          className="max-w-full aria-pressed:border-primary/40 aria-pressed:bg-primary/10 aria-pressed:text-primary"
                          onClick={() => setTagged(new Map(tagged).set(tag, !hasTag(tag)))}
                        >
                          <bdi className="truncate">{tag}</bdi>
                        </Button>
                      ))}
                    </div>
                  </Labelled>
                ) : null}
                {more
                  ? switches.map(([key, hint]) => (
                      <Label row key={key} className="min-h-9 justify-between gap-3 py-1">
                        <span className="flex min-w-0 flex-col">
                          {x.t(`torrents.add.${key}`)}
                          {hint ? (
                            <span className="text-xs text-muted-foreground">
                              {x.t(`torrents.add.${key}Hint`)}
                            </span>
                          ) : null}
                        </span>
                        <Switch
                          checked={as[key]}
                          onCheckedChange={(to) => setAs((was) => ({ ...was, [key]: to }))}
                        />
                      </Label>
                    ))
                  : null}
              </div>
            </div>
          </div>
        )}
        {t || unseen || (others && others.count > 0) ? (
          <DialogFooter
            onClickCapture={(e) => {
              if (!tooSoon()) return;
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            {others && others.count > 0 ? (
              <Button variant="ghost" className="sm:me-auto" onClick={others.none}>
                {x.t("torrents.add.none", { count: others.count + 1 })}
              </Button>
            ) : null}
            <Button variant="outline" onClick={onClose}>
              {x.t("common.cancel")}
            </Button>
            {unseen ? (
              <Button onClick={() => take(text)}>{x.t("torrents.add.look")}</Button>
            ) : mine ? (
              <Button onClick={() => onShow(mine.ref.id)}>{x.t("torrents.add.show")}</Button>
            ) : t === undefined ? null : (
              <WorkingButton disabled={files !== undefined && on.length === 0} press={go}>
                {words}
              </WorkingButton>
            )}
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted-foreground" aria-hidden>
        {label}
      </span>
      {children}
    </div>
  );
}
