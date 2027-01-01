// A thing's details: its file played on top, from where the person stopped;
// what can be done with it, to read and to make; and its links to the rest:
// the download and the channel it came from, the lists it is part of, and
// what was made from it.  A thing may have several files, downloaded, cut
// from one or in a folder of the person's own: one at a time is played and
// acted on, and a press on another brings it in its place.
import {
  AppWindow,
  AudioLines,
  Clapperboard,
  Download,
  ExternalLink,
  FileText,
  FileVideo,
  Folder,
  FolderOpen,
  Languages,
  Layers,
  MessageCircle,
  MoreHorizontal,
  Scissors,
  ScrollText,
  Sparkles,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { ActionIcon } from "@/components/action-icon";
import { Hinted } from "@/components/hint";
import { KeepsFocus } from "@/components/keeps-focus";
import { Pane, type More } from "@/components/pane";
import { PathText } from "@/components/coded";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { WorkingButton } from "@/components/working-button";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { ComingHere, Later, useComesLater } from "@/screens/coming/ComingHere";
import { useFormatsText } from "@/screens/details/FormatGrid";
import { Transcript } from "@/screens/details/Transcript";
import { OneText } from "@/screens/transcripts/make/OneText";
import { speechOf, useReadingOn } from "@/screens/transcripts/make/words";
import { Notes } from "@/screens/playing/Notes";
import { FilePlayer } from "@/screens/transcripts/room/FilePlayer";
import { nameOf } from "@/screens/transcripts/room/playing";
import { offered, type OpenFile } from "@/screens/transcripts/room/room";
import { useOpenFile } from "@/screens/transcripts/room/useOpenFile";
import { useTranslates } from "@/screens/transcripts/translate/Translate";
import {
  type Action,
  type Entry,
  type LibraryItem,
  type Result,
  useItems,
  useOff,
  useOwnFolders,
  useRead,
  type Task,
  useStore,
} from "@/store";
import { actionKey, useAct, useActionText } from "@/view/action";
import { fileActions } from "@/view/fileActions";
import { keyOf } from "@/view/itemKey";
import { windowName } from "@/view/language";
import { arrivedOf, firstFileOf, makeCodes, type Which } from "@/view/libraryEntries";
import { type At, pageShown, useActionPane, useGo } from "@/view/nav";
import { folderTitle } from "@/view/ownFolders";
import { profileNameOf } from "@/view/profile";
import { BesideFiles } from "./BesideFiles";
import type { Found } from "./ItemPane";
import { Picture, SaidLine, useItemWords } from "./bits";
import { Chip, Fact, LastItems, lastActs, LinkLine, Links, OfSite, Row, useOnly } from "./parts";
import type { ItemActs } from "./useItemActs";

const same = (a: Which | undefined, b: Which) => JSON.stringify(a) === JSON.stringify(b);

/** How many of a thing's files, and of its places in lists, are read: more than a pane is read for. */
const MOST = 50;
const fileName = (path: string) => path.split(/[\\/]/).at(-1) ?? path;

// The file picked among the thing's, kept while an action on it has the pane.
let kept: { readonly of: string; readonly which: Which } | undefined;

export function ThingDetails({
  item,
  acts,
  onClose,
  found,
}: {
  item: LibraryItem;
  acts: ItemActs;
  onClose: () => void;
  found: Found | undefined;
}) {
  const { site, id } = item.ref;
  const { records } = useRead<Result>(
    { _tag: "result", where: { item: [{ site, id }] } },
    item.revision,
    MOST,
  );
  const results = (records ?? []).filter((r) => r.state !== "deleted");
  const key = keyOf(item.ref);
  const [picked, setPicked] = useState(() => (kept?.of === key ? kept.which : undefined));
  const show = (which: Which | undefined) => {
    kept = which && { of: key, which };
    setPicked(which);
  };
  useEffect(() => {
    if (kept?.of !== key) kept = undefined;
  }, [key]);
  // Led to one of its files anew, it shows that one.
  const [ledAt, setLedAt] = useState(found?.at);
  if (ledAt !== found?.at) {
    setLedAt(found?.at);
    setPicked(undefined);
  }
  const led: Which | undefined =
    found?.result !== undefined
      ? { result: found.result }
      : found?.own !== undefined
        ? { own: found.own }
        : undefined;
  // Settled once its files are read, so that the one playing never changes by itself while it is there.
  const [first, setFirst] = useState<Which>();
  const there = (w: Which | undefined) =>
    w !== undefined &&
    ("own" in w
      ? item.found?.some((f) => f.ref.id === w.own) === true
      : records === null || results.some((r) => r.ref.id === w.result));
  const settled = there(first);
  const next = records === undefined || settled ? undefined : firstFileOf(item, results);
  useEffect(() => {
    if (next !== undefined) setFirst(next);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- by what it names
  }, [JSON.stringify(next)]);
  const which = there(picked) ? picked : (led ?? (settled ? first : undefined));
  return (
    <OfFile
      item={item}
      acts={acts}
      onClose={() => {
        kept = undefined;
        onClose();
      }}
      found={found}
      results={results}
      which={which}
      show={show}
      whole={records !== undefined && next === undefined}
    />
  );
}

function OfFile({
  item,
  acts,
  onClose,
  found,
  results,
  which,
  show,
  whole,
}: {
  item: LibraryItem;
  acts: ItemActs;
  onClose: () => void;
  found: Found | undefined;
  results: ReadonlyArray<Result>;
  which: Which | undefined;
  show: (w: Which) => void;
  /** Its files are read, so one that isn't named has none. */
  whole: boolean;
}) {
  const x = useText();
  const { site, id } = item.ref;
  const at: At = { item: { site, id }, ...which };
  const file = useOpenFile(which === undefined ? {} : at) ?? undefined;
  const { away, corner, line } = useItemWords();
  const page = pageShown.use();
  const speech = useReadingOn();
  const wrong = away(item);
  const size = file?.result
    ? file.result.files.reduce((n, f) => n + f.size, 0)
    : item.found?.find((f) => which !== undefined && "own" in which && f.ref.id === which.own)
        ?.size;
  const files = file?.result?.files.map((f) => f.path) ?? (file?.path ? [file.path] : []);
  // Playing from the disk comes with the transcripts made here.
  const player = speech && file?.plays ? file : undefined;
  const find = player ? undefined : ["find_it", "pick_result_file", "download_again"];
  const media = file?.result?.files.find((f) => f.output === "media");
  const length =
    file?.result && (file.result.partCopy || file.result.from) && media?.arrived?.duration
      ? Math.round(media.arrived.duration * 1000)
      : item.library?.length;
  // Another of its files comes in the place of the one shown, at the pane's top, and the focus goes with it.
  const top = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const shown = file?.of.id;
  useEffect(() => {
    if (!moved.current || shown === undefined) return;
    moved.current = false;
    top.current?.scrollIntoView({ block: "center" });
    top.current?.focus({ preventScroll: true });
  }, [shown]);
  const body = (
    <div className="flex flex-col gap-4">
      <div
        ref={top}
        role="group"
        aria-label={files[0] === undefined ? item.message : fileName(files[0])}
        tabIndex={-1}
        className="rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {player ? (
          <FilePlayer
            file={player}
            list={page?.has(keyOf(item.ref)) ? page.list : undefined}
            className={cn(
              "w-full overflow-hidden rounded-lg",
              isSound(item, player) ? "h-44" : "aspect-video max-h-[75vh]",
            )}
          />
        ) : (
          <Picture
            item={item.ref}
            chip={item.library?.chip}
            corner={file === undefined && !whole ? undefined : corner(item)}
            className={cn(
              "w-full",
              item.library?.chip === "documents" || item.library?.chip === "files"
                ? "h-32"
                : "aspect-video max-h-[75vh]",
            )}
          />
        )}
      </div>
      <BesideFiles key={keyOf(item.ref)} item={item} />
      {player ? (
        <Notes key={`notes ${keyOf(item.ref)}`} item={item} name={nameOf(player.of)} />
      ) : null}
      {wrong && !player ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">{wrong.text}</span>
          {find?.flatMap((code) => {
            const a = file && offered(file, code);
            return a === undefined ? [] : <Press key={code} a={a} />;
          })}
        </div>
      ) : null}
      {file === undefined ? null : <Does item={item} file={file} at={at} speech={speech} />}
      <Sources item={item} file={file} />
      <PartOf item={item} acts={acts} />
      {which === undefined ? null : (
        <Made
          item={item}
          results={results}
          file={file}
          which={which}
          show={(w) => {
            moved.current = true;
            show(w);
          }}
          at={at}
        />
      )}
      {files.length === 0 ? null : (
        <dl className="grid grid-cols-[fit-content(45%)_minmax(0,1fr)] gap-x-4 divide-y border-t">
          {length === undefined ? null : (
            <Fact label={x.t("library.fact.length")}>{x.length(length)}</Fact>
          )}
          {size ? <Fact label={x.t("library.fact.size")}>{x.bytes(size)}</Fact> : null}
          <Fact label={x.t("library.fact.files", { count: files.length })}>
            <ul className="flex flex-col gap-1">
              {files.map((path) => (
                <li key={path}>
                  <PathText path={path} />
                </li>
              ))}
            </ul>
          </Fact>
        </dl>
      )}
    </div>
  );
  return (
    <Pane
      title={item.message}
      context={<SaidLine parts={line(item)} />}
      closeLabel={x.t("library.pane.close")}
      onClose={onClose}
      extra={<Head item={item} acts={acts} file={file} />}
    >
      {speech ||
      file === undefined ||
      (file.texts.length === 0 && !offered(file, "get_transcript")) ? (
        <div className="p-4">{body}</div>
      ) : (
        <WithTranscript found={found} file={file}>
          {body}
        </WithTranscript>
      )}
    </Pane>
  );
}

/** While this release makes no transcripts, one the site had stands on a tab of its own, as in a download's details. */
function WithTranscript({
  found,
  file,
  children,
}: {
  found: Found | undefined;
  file: OpenFile;
  children: ReactNode;
}) {
  const x = useText();
  const [tab, setTab] = useState(found ? "transcript" : "about");
  const at = found?.at;
  useEffect(() => {
    if (at) setTab("transcript");
  }, [at]);
  return (
    <Tabs value={tab} onValueChange={(v) => setTab(String(v))} className="p-4">
      <TabsList>
        <TabsTrigger value="about">{x.t("library.pane.about")}</TabsTrigger>
        <TabsTrigger value="transcript">{x.t("details.tab.transcript")}</TabsTrigger>
      </TabsList>
      <TabsContent value="about" className="pt-2">
        {children}
      </TabsContent>
      <TabsContent value="transcript" className="pt-2">
        <Transcript
          key={file.of.id}
          result={
            file.result ?? {
              ref: file.of,
              revision: file.revision as Result["revision"],
              transcripts: file.texts,
              actions: [],
              files: [],
            }
          }
          at={at?.moment}
        />
      </TabsContent>
    </Tabs>
  );
}

/** Opening the file in the person's own player and its folder, and the rest of what it offers under ⋯. */
function Head({
  item,
  acts,
  file,
}: {
  item: LibraryItem;
  acts: ItemActs;
  file: OpenFile | undefined;
}) {
  const x = useText();
  const label = useActionText();
  const pane = useActionPane();
  const open = file && offered(file, "open_file");
  const folder = file && offered(file, "show_folder");
  const page = /^https?:\/\//i.test(item.link) ? item.link : undefined;
  const row = (a: Action, onClick = () => acts.run(a)): More => ({
    key: actionKey(a),
    label: label(a),
    icon: <ActionIcon code={a.code} />,
    disabled: a.unavailable !== undefined,
    onClick,
  });
  const { copies, remakes } = fileActions(file?.actions ?? [], file?.state);
  const result = file?.result;
  const plain = ["open_with", "find_it", "pick_result_file", "download_again"].flatMap(
    (code) => (file && offered(file, code)) ?? [],
  );
  const asks = (file?.actions ?? []).filter((a) => a.code === "get_subtitles");
  const more: ReadonlyArray<More> = [
    ...plain.map((a) => row(a)),
    ...(result === undefined
      ? []
      : [...asks, ...copies.filter((a) => !making.has(a.code)), ...remakes].map((a) =>
          // One that asks nothing is done at once.
          a.slots === undefined ? row(a) : row(a, () => pane.show({ action: a, result })),
        )),
    ...(page === undefined
      ? []
      : [
          {
            key: "page",
            label: x.t("library.atSite", { site: x.name.site(item.ref.site) }),
            icon: <ExternalLink aria-hidden />,
            onClick: () => window.open(page, "_blank", "noopener,noreferrer"),
          },
        ]),
  ];
  const last = lastActs(item, acts);
  return (
    <span className="flex shrink-0 items-center gap-1">
      {open === undefined ? null : (
        <Hinted
          hint={x.t("text.openElsewhere")}
          render={
            <Button
              size="sm"
              variant="outline"
              aria-label={x.t("text.openElsewhere")}
              className="@max-md/head:size-7 @max-md/head:border-transparent @max-md/head:px-0"
              onClick={() => acts.run(open)}
            />
          }
        >
          <AppWindow aria-hidden />
          <span className="@max-md/head:hidden">{x.t("text.openElsewhere")}</span>
        </Hinted>
      )}
      {folder === undefined ? null : (
        <Hinted
          hint={label(folder)}
          render={
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={label(folder)}
              onClick={() => acts.run(folder)}
            />
          }
        >
          <FolderOpen aria-hidden />
        </Hinted>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={x.t("queue.moreFor", { title: item.message })}
            />
          }
        >
          <MoreHorizontal aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto max-w-72 min-w-48">
          {more.map((m) => (
            <DropdownMenuItem key={m.key} disabled={m.disabled ?? false} onClick={m.onClick}>
              {m.icon}
              {m.label}
            </DropdownMenuItem>
          ))}
          {more.length > 0 && last.length > 0 ? <DropdownMenuSeparator /> : null}
          <LastItems item={item} acts={acts} />
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}

/** An action as a button of its own, which the core's answer ends. */
function Press({ a }: { a: Action }) {
  const act = useAct();
  const label = useActionText();
  return (
    <WorkingButton
      size="sm"
      variant="outline"
      icon={<ActionIcon code={a.code} />}
      press={() => act(a)}
    >
      {label(a)}
    </WorkingButton>
  );
}

// The rest of its copies are under ⋯.
const making: ReadonlySet<string> = new Set(makeCodes);

/** Whether the file is a sound alone. */
const isSound = (item: LibraryItem, { of, result }: OpenFile) =>
  (result ?? item.found?.find((f) => f.ref.id === of.id))?.kind === "audio";

/** What the file can be read and made into. */
function Does({
  item,
  file,
  at,
  speech,
}: {
  item: LibraryItem;
  file: OpenFile;
  at: At;
  speech: boolean;
}) {
  const x = useText();
  const go = useGo();
  const act = useAct();
  const label = useActionText();
  const pane = useActionPane();
  const { result } = file;
  const translates = useTranslates();
  const has = file.texts.length > 0;
  const work = speechOf(file.making);
  const make =
    offered(file, "make_text") ??
    offered(file, "text_from_sound") ??
    offered(file, "get_transcript");
  const read =
    (on: Pick<At, "side" | "languages"> = {}) =>
    () =>
      go("transcripts", {
        ...at,
        ...(file.task === undefined ? {} : { task: file.task }),
        tab: "transcript",
        ...on,
      });
  const asks = useOff()?.has("ask") === false;
  const makesLater = useComesLater("speech");
  const reads =
    speech && file.plays && (has || work !== undefined || make !== undefined || makesLater);
  // A file of the person's own isn't cut or converted yet: Studio will do both.
  const makes = makeCodes.flatMap((code) => offered(file, code) ?? []);
  const own = file.plays && result === undefined;
  if (!reads && makes.length === 0 && !own) return null;
  const sound = isSound(item, file);
  return (
    <KeepsFocus className="grid grid-cols-[fit-content(30%)_minmax(0,1fr)] gap-x-3 gap-y-2">
      {reads ? (
        <Row label={x.t("library.details.read")}>
          {has ? (
            <>
              <Button size="sm" onClick={read()}>
                <ScrollText aria-hidden />
                {x.t(sound ? "library.details.listenRead" : "library.details.watchRead")}
              </Button>
              {translates && offered(file, "translate_text") ? (
                <Chip onClick={read({ languages: true })}>
                  <Languages aria-hidden />
                  {x.t("text.translate.button")}
                </Chip>
              ) : null}
              <Later area="translate" id="translateTexts">
                <Chip>
                  <Languages aria-hidden />
                  {x.t("text.translate.button")}
                </Chip>
              </Later>
              {asks ? (
                <Chip onClick={read({ side: "summary" })}>
                  <Sparkles aria-hidden />
                  {x.t("text.sides.summary")}
                </Chip>
              ) : (
                <ComingHere id="aiSummary">
                  <Chip>
                    <Sparkles aria-hidden />
                    {x.t("text.sides.summary")}
                  </Chip>
                </ComingHere>
              )}
              {asks ? (
                <Chip onClick={read({ side: "chat" })}>
                  <MessageCircle aria-hidden />
                  {x.t("library.details.ask")}
                </Chip>
              ) : null}
              <Later area="ask" id="askVideo">
                <Chip>
                  <MessageCircle aria-hidden />
                  {x.t("library.details.ask")}
                </Chip>
              </Later>
            </>
          ) : work !== undefined ? (
            // How far it is, its question, or why it ended without one.
            <div className="min-w-0 flex-1">
              <OneText
                of={{ actions: file.actions, ...(file.making ? { makingText: file.making } : {}) }}
              />
            </div>
          ) : (
            <>
              {make === undefined ? null : (
                <WorkingButton size="sm" icon={<AudioLines aria-hidden />} press={() => act(make)}>
                  {label(make)}
                </WorkingButton>
              )}
              <Later area="speech" id="makeTranscripts">
                <Chip>
                  <AudioLines aria-hidden />
                  {x.t("library.makeTexts")}
                </Chip>
              </Later>
            </>
          )}
        </Row>
      ) : null}
      {makes.length > 0 && result !== undefined ? (
        <Row label={x.t("library.details.make")}>
          {makes.map((a) => (
            <Chip key={a.code} onClick={() => pane.show({ action: a, result })}>
              <ActionIcon code={a.code} />
              {label(a)}
            </Chip>
          ))}
          <ComingHere id="studio">
            <Chip>
              <Clapperboard aria-hidden />
              {x.t("coming.studio.name")}
            </Chip>
          </ComingHere>
        </Row>
      ) : own ? (
        <Row label={x.t("library.details.make")}>
          <ComingHere id="studio">
            <span className="flex flex-wrap gap-1.5">
              {makeCodes.map((code) =>
                code !== "trim" && sound ? null : (
                  <Chip key={code}>
                    <ActionIcon code={code} />
                    {x.action({ code, message: code } as never)}
                  </Chip>
                ),
              )}
            </span>
          </ComingHere>
        </Row>
      ) : null}
    </KeepsFocus>
  );
}

/** Where the file shown comes from: its download, who made it, its folder, and getting it again. */
function Sources({ item, file }: { item: LibraryItem; file: OpenFile | undefined }) {
  const x = useText();
  const s = useStore();
  const go = useGo();
  const { day } = useItemWords();
  const formatsText = useFormatsText();
  const only = useOnly();
  const folders = useOwnFolders();
  const result = file?.result;
  // An ended download is in no list the window keeps.
  const { records: tasks } = useRead<Task>(
    file?.task === undefined ? undefined : { _tag: "task", where: { ids: [file.task] } },
    file?.task,
    1,
  );
  const readsProfile = tasks?.find((t) => t.ref.id === file?.task)?.readsProfile;
  const found = file && !result ? item.found?.find((f) => f.ref.id === file.of.id) : undefined;
  const folder = folders?.find((f) => f.ref.id === found?.folder);
  const arrived = result?.formats.find((f) => f.output === "media")?.formats ?? [];
  const profile =
    readsProfile === undefined ? undefined : profileNameOf(x.t, s.profiles, readsProfile);
  const how = [
    ...(profile === undefined ? [] : [profile]),
    ...(arrived.length > 0 ? [formatsText(arrived)] : []),
  ];
  return (
    <Links label={x.t("library.details.comesFrom")}>
      {result ? (
        <LinkLine
          icon={<Download aria-hidden />}
          title={x.t(result.from ? "library.details.madeOn" : "library.details.downloaded", {
            day: day(result.made),
          })}
          sub={how.length > 0 ? <bdi>{how.join(" · ")}</bdi> : undefined}
          {...(file?.task === undefined
            ? {}
            : {
                does: x.t("text.inDownloads"),
                onClick: () => go("queue", { task: file.task! }),
              })}
        />
      ) : null}
      {found ? (
        <LinkLine
          icon={<Folder aria-hidden />}
          title={folder ? <bdi>{folderTitle(folder)}</bdi> : x.t("library.folders.yours")}
          sub={x.t("library.folders.promise")}
          {...(folder === undefined
            ? {}
            : {
                does: x.t("library.details.allInFolder"),
                onClick: () => only({ folder: { id: folder.ref.id, name: folderTitle(folder) } }),
              })}
        />
      ) : null}
      <OfSite item={item} again={result !== undefined} />
    </Links>
  );
}

/** Where the Library's lists hold these things: each place, and the lists themselves. */
function usePlaces(of: ReadonlyArray<LibraryItem["ref"]>, version: string | undefined) {
  const { records } = useRead<Entry>(
    of.length === 0
      ? undefined
      : { _tag: "entry", where: { item: of.map(({ site, id }) => ({ site, id })) } },
    version,
    MOST,
  );
  const places = new Map((records ?? []).map((e) => [keyOf(e.ref.list), e]));
  const lists = useItems([...places.values()].map((e) => e.ref.list)).items.filter(
    (i) => i.library !== undefined,
  );
  return { entries: records ?? [], places, lists };
}

/** The lists in the Library that hold `item`, with its place in each, leading to their pages; a section leads to the page of the course it is in. */
function PartOf({ item, acts }: { item: LibraryItem; acts: ItemActs }) {
  const x = useText();
  const { places, lists } = usePlaces([item.ref], item.library?.newest);
  const sections = lists.filter((l) => l.library?.shown === "inside");
  const above = usePlaces(
    sections.map((l) => l.ref),
    item.library?.newest,
  );
  const wholeOf = (l: LibraryItem) =>
    l.library?.shown !== "inside"
      ? undefined
      : above.lists.find((w) =>
          above.entries.some(
            (e) => keyOf(e.ref.list) === keyOf(w.ref) && keyOf(e.leadsTo) === keyOf(l.ref),
          ),
        );
  return lists.length === 0 ? null : (
    <Links label={x.t("library.fact.lists")}>
      {lists.map((l) => {
        const whole = wholeOf(l);
        const place = places.get(keyOf(l.ref))?.numbers.place;
        const { all } = arrivedOf(l);
        return (
          <LinkLine
            key={keyOf(l.ref)}
            icon={<Layers aria-hidden />}
            title={<bdi>{(whole ?? l).message}</bdi>}
            sub={
              whole !== undefined ? (
                <bdi>{l.message}</bdi>
              ) : place === undefined || place > all ? undefined : (
                x.t("library.ofAll", { count: x.number(place), total: x.number(all) })
              )
            }
            onClick={() => acts.open(whole ?? l)}
          />
        );
      })}
    </Links>
  );
}

/** What the file shown was made from, what was made from it, its texts among them, and the thing's other files. */
function Made({
  item,
  results,
  file,
  which,
  show,
  at,
}: {
  item: LibraryItem;
  results: ReadonlyArray<Result>;
  file: OpenFile | undefined;
  which: Which;
  show: (w: Which) => void;
  at: At;
}) {
  const x = useText();
  const go = useGo();
  const speech = useReadingOn();
  const { day } = useItemWords();
  const formatsText = useFormatsText();
  const folders = useOwnFolders();
  const id = "result" in which ? which.result : undefined;
  const sources = new Set(results.find((r) => r.ref.id === id)?.from?.results.map((r) => r.id));
  const made = results.filter((r) => r.from?.results.some((f) => f.id === id));
  const origin = results.filter((r) => sources.has(r.ref.id));
  const rest = results.filter((r) => r.ref.id !== id && !made.includes(r) && !origin.includes(r));
  const own = (item.found ?? []).filter((f) => !same(which, { own: f.ref.id }));
  const line = (r: Result) => {
    const media = r.files.find((f) => f.output === "media") ?? r.files[0];
    const arrived = r.formats.find((f) => f.output === "media")?.formats ?? [];
    return (
      <LinkLine
        key={r.ref.id}
        icon={
          r.partCopy ? (
            <Scissors aria-hidden />
          ) : r.kind === "audio" ? (
            <AudioLines aria-hidden />
          ) : r.kind === "video" ? (
            <FileVideo aria-hidden />
          ) : (
            <FileText aria-hidden />
          )
        }
        title={<bdi>{media ? fileName(media.path) : r.message}</bdi>}
        sub={x.joined([
          r.state === "present" ? undefined : x.t(`library.folders.file.${r.state}`),
          arrived.length > 0 ? formatsText(arrived) : undefined,
          media ? x.bytes(media.size) : undefined,
          day(r.made),
        ])}
        onClick={() => show({ result: r.ref.id })}
      />
    );
  };
  const texts = speech ? (file?.texts ?? []) : [];
  return (
    <>
      {origin.length > 0 ? (
        <Links label={x.t("library.details.madeFrom")}>{origin.map(line)}</Links>
      ) : null}
      {made.length + texts.length > 0 ? (
        <Links label={x.t("library.details.madeOfIt")}>
          {texts.length > 0 ? (
            <LinkLine
              icon={<ScrollText aria-hidden />}
              title={x.t(
                texts.some((t) => t.source === "translated")
                  ? "library.details.transcriptsToo"
                  : "library.details.transcripts",
                { count: texts.length },
              )}
              sub={x.joined([
                ...new Set(
                  texts.flatMap((t) =>
                    t.language === undefined ? [] : [windowName(t.language, x.lang)],
                  ),
                ),
              ])}
              onClick={() =>
                go("transcripts", {
                  ...at,
                  ...(file?.task === undefined ? {} : { task: file.task }),
                  tab: "transcript",
                })
              }
            />
          ) : null}
          {made.map(line)}
        </Links>
      ) : null}
      {rest.length + own.length > 0 ? (
        <Links label={x.t("library.details.others")}>
          {rest.map(line)}
          {own.map((f) => {
            const folder = folders?.find((o) => o.ref.id === f.folder);
            return (
              <LinkLine
                key={f.ref.id}
                icon={<Folder aria-hidden />}
                title={<bdi>{fileName(f.path)}</bdi>}
                sub={x.joined([
                  f.state === "present" ? undefined : x.t(`library.folders.file.${f.state}`),
                  folder ? folderTitle(folder) : x.t("library.folders.yours"),
                  x.bytes(f.size),
                ])}
                onClick={() => show({ own: f.ref.id })}
              />
            );
          })}
        </Links>
      ) : null}
    </>
  );
}
