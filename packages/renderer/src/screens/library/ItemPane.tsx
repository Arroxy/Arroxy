// A Library entry's details in the side pane: its picture, what it is, where
// its files are and how they stand, and what can be done with it.  A list
// says what it has and lacks and leads to its page; a thing's file offers
// its own actions, which are its result's, those that change or copy it
// under one menu as everywhere, and its transcript, on a tab of its own.
import { ExternalLink } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { leadWords } from "@arroxy/client/formats";
import { ActionIcon } from "@/components/action-icon";
import { Pane, SplitButton, type More } from "@/components/pane";
import { PathText } from "@/components/coded";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useText } from "@/i18n";
import { useFormatsText } from "@/screens/details/FormatGrid";
import {
  type Spoken,
  Transcript,
  useTranscriptIn,
  useTranscriptsOn,
} from "@/screens/details/Transcript";
import { DetailsReading } from "@/screens/details/TaskDetails";
import { TranscriptPane } from "@/screens/transcripts/TranscriptPane";
import {
  type Action,
  type Entry,
  type LibraryItem,
  useItems,
  useOwnFolders,
  useRead,
  useResultNow,
} from "@/store";
import { useActionText } from "@/view/action";
import { fileActions } from "@/view/fileActions";
import { itemOfKey, keyOf } from "@/view/itemKey";
import { useLibrarySite } from "@/view/ownFolders";
import {
  arrivedOf,
  foundActions,
  isList,
  makerOf,
  resultOf,
  sortOf,
  useLibraryOn,
  wordOf,
} from "@/view/libraryEntries";
import { type At, itemPaneShows, useActionPane } from "@/view/nav";
import { Picture, SaidLine, useItemWords } from "./bits";
import { actionOf } from "./ItemMenu";
import { type ItemActs, useItemActs } from "./useItemActs";

export function ItemPane({ of, onClose }: { of: string; onClose: () => void }) {
  // Another thing opened while a write was on its way stays.
  return <Details of={of} onLeft={() => itemPaneShows(of) && onClose()} onClose={onClose} />;
}

/** The file whose transcript the details open on, by its result or as one of the person's own, and the go that led there: each new one shows it, at its moment. */
type Found = Pick<At, "result" | "own"> & { readonly at: At };

/**
 * The transcript `at` leads to, of a file no download in Downloads shows: the
 * details of the thing it is a file of, on that file's transcript.
 */
export function FilePane({ at, onClose }: { at: At; onClose: () => void }) {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => void (mounted.current = false);
  }, []);
  const its = {
    // Taken out or put back, it still says what it said, and stays on the page behind.
    onLeft: (moved: "trash" | "within") => moved === "trash" && mounted.current && onClose(),
    onClose,
  };
  return at.own !== undefined && at.item !== undefined ? (
    <Details of={keyOf(at.item)} found={{ own: at.own, at }} {...its} />
  ) : at.result !== undefined ? (
    <ResultPane id={at.result} at={at} {...its} />
  ) : null;
}

/** A result's: its transcript by itself where the Library is off or doesn't hold the thing. */
function ResultPane({
  id,
  at,
  onLeft,
  onClose,
}: { id: string; at: At } & Pick<Parameters<typeof Details>[0], "onLeft" | "onClose">) {
  const library = useLibraryOn();
  const result = useResultNow(id);
  const { items, read } = useItems(library && result ? [result.item] : []);
  const item = items[0];
  // Settled as it opens, so what someone reads never turns into the other.
  const [of, setOf] = useState<string | null>();
  useEffect(() => {
    if (of !== undefined || result === undefined || !read) return;
    setOf(item?.library !== undefined && !isList(item) ? keyOf(item.ref) : null);
  }, [of, result, read, item]);
  if (of === undefined) return <DetailsReading onClose={onClose} />;
  if (of === null) return <TranscriptPane id={id} at={at.moment} onClose={onClose} />;
  // The file removed meanwhile, the thing's details go on with what else it has.
  const there = result && result.state !== "deleted";
  return (
    <Details
      of={of}
      found={there ? { result: id, at } : undefined}
      onLeft={onLeft}
      onClose={onClose}
    />
  );
}

/** `onLeft`: called once a write here has moved the thing, to the trash or between Taken out and the rest. */
function Details({
  of,
  found,
  onLeft,
  onClose,
}: {
  of: string;
  found?: Found | undefined;
  onLeft: (moved: "trash" | "within") => void;
  onClose: () => void;
}) {
  const x = useText();
  const { items, read } = useItems([itemOfKey(of)]);
  const item = items.find((i) => keyIs(i, of));
  const { acts, dialog } = useItemActs(onLeft);
  return (
    <>
      {item ? (
        isList(item) ? (
          <ListDetails item={item} acts={acts} onClose={onClose} />
        ) : (
          <ThingDetails item={item} acts={acts} onClose={onClose} found={found} />
        )
      ) : (
        <Pane title={x.t("details.label")} closeLabel={x.t("library.pane.close")} onClose={onClose}>
          {read ? (
            <p className="p-4 text-sm text-muted-foreground">{x.t("library.listGone")}</p>
          ) : null}
        </Pane>
      )}
      {dialog}
    </>
  );
}
const keyIs = (i: LibraryItem, key: string) => {
  const k = itemOfKey(key);
  return i.ref.site === k.site && i.ref.id === k.id;
};

/** A label with what it says, one line of the details. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="col-span-2 grid grid-cols-subgrid py-1.5 text-sm">
      <dt className="min-w-16 [overflow-wrap:anywhere] text-muted-foreground">{label}</dt>
      <dd className="min-w-0 [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function Shell({
  item,
  acts,
  onClose,
  main,
  more,
  transcript,
  found,
  children,
}: {
  item: LibraryItem;
  acts: ItemActs;
  onClose: () => void;
  main: { readonly label: string; readonly run: () => unknown; readonly off?: boolean } | undefined;
  more: ReadonlyArray<More>;
  /** What stands on the Transcript tab; without one there are no tabs. */
  transcript?: ReactNode;
  found?: Found | undefined;
  children: ReactNode;
}) {
  const x = useText();
  const label = useActionText();
  const { corner, line } = useItemWords();
  const [tab, setTab] = useState(found ? "transcript" : "about");
  const at = found?.at;
  useEffect(() => {
    if (at) setTab("transcript");
  }, [at]);
  const page = /^https?:\/\//i.test(item.link) ? item.link : undefined;
  const last = (["put_back", "take_out", "move_to_trash"] as const).flatMap((code): More[] => {
    const a = actionOf(item, code);
    if (a === undefined) return [];
    const run = { put_back: acts.putBack, take_out: acts.takeOut, move_to_trash: acts.trash }[code];
    return [
      {
        key: code,
        label: code === "move_to_trash" ? x.t("common.asksFirst", { label: label(a) }) : label(a),
        ends: code !== "put_back",
        onClick: () => void run([item]),
      },
    ];
  });
  const about = (
    <div className="flex flex-col gap-3">
      <Picture
        item={item.ref}
        chip={item.library?.chip}
        corner={corner(item)}
        className="aspect-video w-full"
      />
      {/* As wide as the longest label, in any language and text size, and never half the pane. */}
      <dl className="grid grid-cols-[fit-content(45%)_minmax(0,1fr)] gap-x-4 divide-y">
        {children}
      </dl>
    </div>
  );
  return (
    <Pane
      title={item.message}
      context={<SaidLine parts={line(item)} />}
      closeLabel={x.t("library.pane.close")}
      onClose={onClose}
      extra={
        page ? (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={x.t("library.atSite", { site: x.name.site(item.ref.site) })}
            onClick={() => window.open(page, "_blank", "noopener,noreferrer")}
          >
            <ExternalLink aria-hidden />
          </Button>
        ) : undefined
      }
      actions={
        main ? (
          <SplitButton
            label={main.label}
            disabled={main.off ?? false}
            onClick={() => void main.run()}
            more={[...more, ...last]}
            moreLabel={x.t("queue.moreFor", { title: item.message })}
          />
        ) : undefined
      }
    >
      {transcript === undefined ? (
        <div className="p-4">{about}</div>
      ) : (
        <Tabs value={tab} onValueChange={(v) => setTab(String(v))} className="p-4">
          <TabsList>
            <TabsTrigger value="about">{x.t("library.pane.about")}</TabsTrigger>
            <TabsTrigger value="transcript">{x.t("details.tab.transcript")}</TabsTrigger>
          </TabsList>
          <TabsContent value="about" className="pt-2">
            {about}
          </TabsContent>
          <TabsContent value="transcript" className="pt-2">
            {transcript}
          </TabsContent>
        </Tabs>
      )}
    </Pane>
  );
}

/** What a file of the person's own holds, in a few words, such as "1080p H.264"; none where nothing says. */
const heldWords = (
  x: ReturnType<typeof useText>,
  {
    height,
    videoCodec,
    audioCodec,
    audioBitrate,
  }: NonNullable<LibraryItem["found"]>[number]["arrived"],
) =>
  leadWords(
    x.t,
    height
      ? { height, ...(videoCodec === undefined ? {} : { codec: videoCodec }) }
      : {
          ...(audioCodec === undefined ? {} : { codec: audioCodec }),
          ...(audioBitrate === undefined ? {} : { bitrate: audioBitrate }),
        },
    "",
  );

/** How many of a thing's places in lists are read: more than a pane is read for. */
const PLACES = 50;

/** The lists in the Library that hold `item`, each leading to its page. */
function PartOf({ item, acts }: { item: LibraryItem; acts: ItemActs }) {
  const x = useText();
  const { site, id } = item.ref;
  const { records } = useRead<Entry>(
    { _tag: "entry", where: { item: [{ site, id }] } },
    item.library?.newest,
    PLACES,
  );
  const lists = new Map((records ?? []).map((e) => [keyOf(e.ref.list), e.ref.list]));
  const held = useItems([...lists.values()]).items.filter((i) => i.library !== undefined);
  return held.length === 0 ? null : (
    <Fact label={x.t("library.fact.lists")}>
      <ul className="flex flex-col gap-1">
        {held.map((l) => (
          <li key={keyOf(l.ref)}>
            <Button
              variant="link"
              className="h-auto min-h-0 max-w-full border-0 p-0 text-start font-normal whitespace-normal"
              onClick={() => acts.open(l)}
            >
              <bdi>{l.message}</bdi>
            </Button>
          </li>
        ))}
      </ul>
    </Fact>
  );
}

function ListDetails({
  item,
  acts,
  onClose,
}: {
  item: LibraryItem;
  acts: ItemActs;
  onClose: () => void;
}) {
  const x = useText();
  const { away, day } = useItemWords();
  const l = item.library;
  const { have, all } = arrivedOf(item);
  const word = wordOf(item);
  const get = actionOf(item, "get_missing");
  const folder = item.list?.folders[0]?.folder;
  const by = makerOf(item);
  const wrong = away(item);
  return (
    <Shell
      item={item}
      acts={acts}
      onClose={onClose}
      main={{
        label: x.t("library.showThem", { count: have, word }),
        run: () => acts.open(item),
      }}
      more={[
        ...(get
          ? [
              {
                key: "get",
                label: x.t("library.getMissing", { count: get.size?.count ?? 0 }),
                onClick: () => void acts.getMissing(item),
              },
            ]
          : []),
        ...(folder
          ? [
              {
                key: "folder",
                label: x.t("action.reveal"),
                icon: <ActionIcon code="show_folder" />,
                onClick: () => acts.reveal(item),
              },
            ]
          : []),
      ]}
    >
      <Fact label={x.t("library.fact.sort")}>{x.t(`library.sort.${sortOf(item)}`)}</Fact>
      <Fact label={x.t("library.fact.has")}>
        {have < all
          ? x.t("library.thingsOf", { count: have, total: all, word })
          : x.t("library.things", { count: have, word })}
        {l?.takenOut ? (
          <span className="block text-muted-foreground">
            {x.t("library.countTakenOut", { count: l.takenOut })}
          </span>
        ) : null}
        {wrong ? <span className="block font-medium">{wrong.text}</span> : null}
      </Fact>
      {by ? <Fact label={x.t("library.fact.by")}>{by}</Fact> : null}
      <Fact label={x.t("library.fact.from")}>{x.name.site(item.ref.site)}</Fact>
      {l ? <Fact label={x.t("library.fact.newest")}>{day(l.newest)}</Fact> : null}
      {l?.length === undefined ? null : (
        <Fact label={x.t("library.fact.length")}>{x.length(l.length)}</Fact>
      )}
      {l?.size ? <Fact label={x.t("library.fact.size")}>{x.bytes(l.size)}</Fact> : null}
      {folder ? (
        <Fact label={x.t("library.fact.folder")}>
          <PathText path={folder} />
        </Fact>
      ) : null}
    </Shell>
  );
}

function ThingDetails({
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
  // A thing may have several files: the one found is the one shown.
  const id = found?.result ?? resultOf(item);
  return id === undefined ? (
    <ThingFacts item={item} acts={acts} onClose={onClose} result={undefined} found={found} />
  ) : (
    <OfResult key={id} id={id} item={item} acts={acts} onClose={onClose} found={found} />
  );
}
function OfResult({
  id,
  ...rest
}: Omit<Parameters<typeof ThingFacts>[0], "result"> & { id: string }) {
  return <ThingFacts {...rest} result={useResultNow(id) ?? undefined} />;
}

function ThingFacts({
  item,
  acts,
  onClose,
  result,
  found: led,
}: {
  item: LibraryItem;
  acts: ItemActs;
  onClose: () => void;
  result: NonNullable<ReturnType<typeof useResultNow>> | undefined;
  found: Found | undefined;
}) {
  const x = useText();
  const label = useActionText();
  const { away, day } = useItemWords();
  const pane = useActionPane();
  const offered = (result?.actions ?? []) as ReadonlyArray<Action>;
  const by = (code: string) => offered.find((a) => a.code === code && a.unavailable === undefined);
  const asks = (code: string) => offered.filter((a) => a.code === code);
  const { copies, remakes, find } = fileActions(offered, result?.state);
  // The person's own file stands in where no download of it is there.
  const own = foundActions(item);
  const ownBy = (code: string) => own?.find((a) => a.code === code);
  const main =
    ownBy("open_file") ?? by("open_file") ?? by("show_folder") ?? find[0] ?? by("download_again");
  const others = [
    ...["open_with", "show_folder"].flatMap((code) => ownBy(code) ?? by(code) ?? []),
    ...["download_again"].flatMap((code) => by(code) ?? []),
    ...find,
  ].filter((a) => a !== main);
  const l = item.library;
  const wrong = away(item);
  const maker = makerOf(item);
  const files = result?.files ?? [];
  const found = item.found ?? [];
  const inFolders = useOwnFolders();
  const nameOf = useLibrarySite();
  const arrived = result?.formats.find((f) => f.output === "media")?.formats ?? [];
  const formatsText = useFormatsText();
  // The file that says it: the one led to, else a download, else one of the person's own,
  // and with none, the download that can get one.
  const ofResult = useTranscriptIn(result?.ref.id);
  const on = useTranscriptsOn();
  const says = (f: Pick<Spoken, "transcripts">) => (f.transcripts ?? []).length > 0;
  const ofOwn =
    !on || led?.result !== undefined || (led === undefined && ofResult && says(ofResult))
      ? undefined
      : found.find((f) => says(f) && (led?.own === undefined || f.ref.id === led.own));
  const spoken: Spoken | undefined =
    ofOwn === undefined
      ? ofResult
      : {
          ref: ofOwn.ref,
          revision: item.revision,
          transcripts: ofOwn.transcripts ?? [],
          actions: [],
          files: [],
        };
  const row = (a: Action, onClick = () => acts.run(a)): More => ({
    key: a.code,
    label: label(a),
    icon: <ActionIcon code={a.code} />,
    disabled: a.unavailable !== undefined,
    onClick,
  });
  return (
    <Shell
      item={item}
      acts={acts}
      onClose={onClose}
      main={main ? { label: label(main), run: () => acts.run(main) } : undefined}
      transcript={spoken && <Transcript key={spoken.ref.id} result={spoken} at={led?.at.moment} />}
      found={led}
      more={[
        ...others.map((a) => row(a)),
        ...(result === undefined
          ? []
          : [...asks("get_subtitles"), ...copies, ...remakes].map((a) =>
              row(a, () => pane.show({ action: a, result })),
            )),
      ]}
    >
      {wrong ? <Fact label={x.t("library.fact.state")}>{wrong.text}</Fact> : null}
      {maker ? <Fact label={x.t("library.fact.by")}>{maker}</Fact> : null}
      <Fact label={x.t("library.fact.from")}>
        {nameOf(item.ref.site)}
        {item.gone ? (
          <span className="block text-muted-foreground">
            {x.t("library.goneFrom", { site: x.name.site(item.ref.site) })}
          </span>
        ) : null}
      </Fact>
      {l ? (
        <Fact label={x.t(resultOf(item) ? "library.fact.newest" : "library.folders.dated")}>
          {day(l.newest)}
        </Fact>
      ) : null}
      {l?.length === undefined ? null : (
        <Fact label={x.t("library.fact.length")}>{x.length(l.length)}</Fact>
      )}
      {l?.size ? <Fact label={x.t("library.fact.size")}>{x.bytes(l.size)}</Fact> : null}
      {arrived.length > 0 ? (
        <Fact label={x.t("library.fact.arrived")}>
          <bdi>{formatsText(arrived)}</bdi>
        </Fact>
      ) : null}
      <PartOf item={item} acts={acts} />
      {found.length > 0 ? (
        <Fact label={x.t("library.folders.in")}>
          <ul className="flex flex-col gap-1.5">
            {found.map((f) => (
              <li key={f.ref.id}>
                <bdi>
                  {inFolders?.find((o) => o.ref.id === f.folder)?.message ??
                    x.t("library.folders.yours")}
                </bdi>
                <span className="block text-xs text-muted-foreground">
                  <PathText path={f.path} />
                </span>
                <span className="block text-xs text-muted-foreground">
                  {x.joined([
                    ...(f.state === "present" ? [] : [x.t(`library.folders.file.${f.state}`)]),
                    ...(f.readable
                      ? [heldWords(x, f.arrived)].filter(Boolean)
                      : [x.t("library.folders.broken")]),
                    // Alone, the thing's own size says it.
                    ...(found.length + files.length > 1 ? [x.bytes(f.size)] : []),
                  ])}
                </span>
                {/* The verbs above act on one file; each of several has its own here. */}
                {found.length + files.length > 1 ? (
                  <span className="flex flex-wrap gap-1 pt-1">
                    {(f.actions as ReadonlyArray<Action>).map((a) => (
                      <Button key={a.code} size="xs" variant="outline" onClick={() => acts.run(a)}>
                        <ActionIcon code={a.code} />
                        {label(a)}
                      </Button>
                    ))}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </Fact>
      ) : null}
      {files.length > 0 ? (
        <Fact label={x.t("library.fact.files", { count: files.length })}>
          <ul className="flex flex-col gap-1">
            {files.map((f) => (
              <li key={f.path}>
                <PathText path={f.path} />
              </li>
            ))}
          </ul>
        </Fact>
      ) : null}
    </Shell>
  );
}
