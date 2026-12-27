// A Library entry's details in the side pane: its picture, what it is, where
// its files are and how they stand, and what can be done with it.  A list
// says what it has and lacks and leads to its page; a thing's file offers
// its own actions, which are its result's, those that change or copy it
// under one menu as everywhere, and its transcript, on a tab of its own.
import { ExternalLink } from "lucide-react";
import { type ReactNode, useState } from "react";
import { ActionIcon } from "@/components/action-icon";
import { Pane, SplitButton, type More } from "@/components/pane";
import { PathText } from "@/components/coded";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useText } from "@/i18n";
import { useFormatsText } from "@/screens/details/FormatGrid";
import { Transcript, useTranscriptIn } from "@/screens/details/Transcript";
import {
  type Action,
  type Entry,
  type LibraryItem,
  useItems,
  useRead,
  useResultNow,
} from "@/store";
import { useActionText } from "@/view/action";
import { fileActions } from "@/view/fileActions";
import { itemOfKey, keyOf } from "@/view/itemKey";
import { arrivedOf, isList, makerOf, resultOf, sortOf, wordOf } from "@/view/libraryEntries";
import { itemPaneShows, useActionPane } from "@/view/nav";
import { Picture, SaidLine, useItemWords } from "./bits";
import { actionOf } from "./ItemMenu";
import { type ItemActs, useItemActs } from "./useItemActs";

export function ItemPane({ of, onClose }: { of: string; onClose: () => void }) {
  const x = useText();
  const { items, read } = useItems([itemOfKey(of)]);
  const item = items.find((i) => keyIs(i, of));
  // Another thing opened while a write was on its way stays.
  const { acts, dialog } = useItemActs(() => itemPaneShows(of) && onClose());
  return (
    <>
      {item ? (
        isList(item) ? (
          <ListDetails item={item} acts={acts} onClose={onClose} />
        ) : (
          <ThingDetails item={item} acts={acts} onClose={onClose} />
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
  children,
}: {
  item: LibraryItem;
  acts: ItemActs;
  onClose: () => void;
  main: { readonly label: string; readonly run: () => unknown; readonly off?: boolean } | undefined;
  more: ReadonlyArray<More>;
  /** What stands on the Transcript tab; without one there are no tabs. */
  transcript?: ReactNode;
  children: ReactNode;
}) {
  const x = useText();
  const label = useActionText();
  const { corner, line } = useItemWords();
  const [tab, setTab] = useState("about");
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
}: {
  item: LibraryItem;
  acts: ItemActs;
  onClose: () => void;
}) {
  const id = resultOf(item);
  return id === undefined ? (
    <ThingFacts item={item} acts={acts} onClose={onClose} result={undefined} />
  ) : (
    <OfResult key={id} id={id} item={item} acts={acts} onClose={onClose} />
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
}: {
  item: LibraryItem;
  acts: ItemActs;
  onClose: () => void;
  result: NonNullable<ReturnType<typeof useResultNow>> | undefined;
}) {
  const x = useText();
  const label = useActionText();
  const { away, day } = useItemWords();
  const pane = useActionPane();
  const offered = (result?.actions ?? []) as ReadonlyArray<Action>;
  const by = (code: string) => offered.find((a) => a.code === code && a.unavailable === undefined);
  const asks = (code: string) => offered.filter((a) => a.code === code);
  const { copies, remakes, find } = fileActions(offered, result?.state);
  const main = by("open_file") ?? by("show_folder") ?? find[0] ?? by("download_again");
  const others = [
    ...["open_with", "show_folder", "download_again"].flatMap((code) => by(code) ?? []),
    ...find,
  ].filter((a) => a !== main);
  const l = item.library;
  const wrong = away(item);
  const maker = makerOf(item);
  const files = result?.files ?? [];
  const arrived = result?.formats.find((f) => f.output === "media")?.formats ?? [];
  const formatsText = useFormatsText();
  const spoken = useTranscriptIn(result?.ref.id);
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
      transcript={spoken && <Transcript key={spoken.ref.id} result={spoken} />}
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
        {x.name.site(item.ref.site)}
        {item.gone ? (
          <span className="block text-muted-foreground">
            {x.t("library.goneFrom", { site: x.name.site(item.ref.site) })}
          </span>
        ) : null}
      </Fact>
      {l ? <Fact label={x.t("library.fact.newest")}>{day(l.newest)}</Fact> : null}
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
