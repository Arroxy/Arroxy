// A list's details, such as a course's or an album's, built as a thing's are
// (ThingDetails.tsx): what can be done with what it holds on top, then where
// it comes from, the first of what it holds and the way to all of it, and the
// transcripts made of it.
import {
  Folder,
  AudioLines,
  Download,
  File,
  FolderOpen,
  Languages,
  Layers,
  MoreHorizontal,
  ScrollText,
  Search,
} from "lucide-react";
import { PathText } from "@/components/coded";
import { playItem } from "@/screens/playing/ask";
import { GoOn } from "@/screens/playing/GoOn";
import { HowFar, PlayedTo, PlayLine } from "@/screens/playing/PlayOn";
import { Hinted } from "@/components/hint";
import { Pane } from "@/components/pane";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { KeepsFocus } from "@/components/keeps-focus";
import { WorkingButton } from "@/components/working-button";
import { useText } from "@/i18n";
import { Later, useComesLater } from "@/screens/coming/ComingHere";
import { useHowMany } from "@/screens/transcripts/make/TextsLine";
import { useMakingMoves, useReadingOn } from "@/screens/transcripts/make/words";
import { useTexts } from "@/screens/transcripts/set/texts";
import { useTranslates } from "@/screens/transcripts/translate/Translate";
import {
  type Action,
  type LibraryItem,
  type OwnFolder,
  type Queue,
  useOwnFolders,
  usePages,
} from "@/store";
import { useAct } from "@/view/action";
import { keyOf } from "@/view/itemKey";
import { arrivedOf, wordOf } from "@/view/libraryEntries";
import { useGo, useItemPane } from "@/view/nav";
import { folderTitle } from "@/view/ownFolders";
import { BesideFiles } from "./BesideFiles";
import { Picture, SaidLine, useItemWords } from "./bits";
import { ItemMenu } from "./ItemMenu";
import { actionOf, Chip, Fact, LinkLine, Links, OfSite, Row, useOnly } from "./parts";
import type { ItemActs } from "./useItemActs";

/** The site of the courses made of the person's own folders, which nothing was downloaded for. */
const FOLDER = "folder";
/** How many of what it holds stand here; all of it is on its page. */
const NAMED = 5;
const itsOrder = { sort: "listed" };
// What it holds that has files, whether the list itself was taken out or not.
const withFiles = ["entry", "inside", "inside_taken_out"];

export function ListDetails({
  item,
  acts,
  onClose,
}: {
  item: LibraryItem;
  acts: ItemActs;
  onClose: () => void;
}) {
  const x = useText();
  const { away, corner, day, line } = useItemWords();
  const texts = useMakingMoves();
  const { site, id } = item.ref;
  const holds = usePages<LibraryItem>(
    { _tag: "item", where: { list: [{ site, id }], shown: withFiles, isList: false } },
    `${item.revision} ${texts}`,
    itsOrder,
  );
  const l = item.library;
  const { have, all } = arrivedOf(item);
  const word = wordOf(item);
  const get = actionOf(item, "get_missing");
  const folder = item.list?.folders[0]?.folder;
  const wrong = away(item);
  const only = useOnly();
  // A section's key goes on from its course's.
  const its = (f: OwnFolder) =>
    f.courses?.find((c) => site === FOLDER && c.item && `${id}/`.startsWith(`${c.item.id}/`));
  const mine = useOwnFolders()?.find(its);
  // Where the whole folder is the course, the Library has nothing of it to show but this.
  const alone = mine !== undefined && its(mine)?.path === "";
  const open = x.t("library.showThem", { count: have, word });
  return (
    <Pane
      title={item.message}
      context={<SaidLine parts={line(item)} />}
      closeLabel={x.t("library.pane.close")}
      onClose={onClose}
      extra={
        <span className="flex shrink-0 items-center gap-1">
          <Hinted
            hint={open}
            render={
              <Button
                size="sm"
                variant="outline"
                aria-label={open}
                className="@max-md/head:size-7 @max-md/head:border-transparent @max-md/head:px-0"
                onClick={() => acts.open(item)}
              />
            }
          >
            <Layers aria-hidden />
            <span className="@max-md/head:hidden">{open}</span>
          </Hinted>
          {folder === undefined ? null : (
            <Hinted
              hint={x.t("action.reveal")}
              render={
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={x.t("action.reveal")}
                  onClick={() => acts.reveal(item)}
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
            <ItemMenu item={item} acts={acts} opens={false} />
          </DropdownMenu>
        </span>
      }
    >
      <div className="flex flex-col gap-4 p-4">
        <div className="relative">
          <Picture
            item={item.ref}
            chip={l?.chip}
            corner={corner(item)}
            className="aspect-video max-h-[50vh] w-full"
          />
          <PlayedTo item={item} />
        </div>
        <BesideFiles key={keyOf(item.ref)} item={item} />
        {wrong ? <p className="text-sm font-medium">{wrong.text}</p> : null}
        <GoOn list={item} />
        <Reads list={item} acts={acts} offers={holds?.actions ?? []} making={holds?.making} />
        <Links label={x.t("library.details.comesFrom")}>
          {l && site !== FOLDER ? (
            <LinkLine
              icon={<Download aria-hidden />}
              title={x.t("library.details.downloaded", { day: day(l.newest) })}
            />
          ) : null}
          {get ? (
            <LinkLine
              icon={<Download aria-hidden />}
              title={x.t("library.getMissing", { count: get.size?.count ?? 0 })}
              sub={l?.missing ? x.t("library.missing", { count: l.missing }) : undefined}
              onClick={() => void acts.getMissing(item)}
            />
          ) : null}
          {mine ? (
            <LinkLine
              icon={<Folder aria-hidden />}
              title={<bdi>{folderTitle(mine)}</bdi>}
              sub={x.t("library.folders.promise")}
              does={x.t("library.details.allInFolder")}
              onClick={
                alone
                  ? undefined
                  : () => only({ folder: { id: mine.ref.id, name: folderTitle(mine) } })
              }
            />
          ) : null}
          <OfSite item={item} again />
        </Links>
        <Holds
          list={item}
          items={holds?.records ?? []}
          open={open}
          onOpen={() => acts.open(item)}
        />
        <Transcripts list={item} />
        <dl className="grid grid-cols-[fit-content(45%)_minmax(0,1fr)] gap-x-4 divide-y border-t">
          <Fact label={x.t("library.fact.has")}>
            {have < all
              ? x.t("library.thingsOf", { count: have, total: all, word })
              : x.t("library.things", { count: have, word })}
            {l?.takenOut ? (
              <span className="block text-muted-foreground">
                {x.t("library.countTakenOut", { count: l.takenOut })}
              </span>
            ) : null}
          </Fact>
          {l?.length === undefined ? null : (
            <Fact label={x.t("library.fact.length")}>{x.length(l.length)}</Fact>
          )}
          {l?.size ? <Fact label={x.t("library.fact.size")}>{x.bytes(l.size)}</Fact> : null}
          {folder ? (
            <Fact label={x.t("library.fact.folder")}>
              <PathText path={folder} />
            </Fact>
          ) : null}
        </dl>
      </div>
    </Pane>
  );
}

/** What can be done with what it says; nothing for one that holds nothing said, such as pictures. */
function Reads({
  list,
  acts,
  offers,
  making,
}: {
  list: LibraryItem;
  acts: ItemActs;
  /** What the core offers on all it holds. */
  offers: ReadonlyArray<Action>;
  /** The texts being made of that. */
  making: Queue["makingText"];
}) {
  const x = useText();
  const go = useGo();
  const act = useAct();
  const speech = useReadingOn();
  const translates = useTranslates();
  const howMany = useHowMany();
  const later = useComesLater("speech");
  const texts = useTexts(list.ref);
  const { site, id } = list.ref;
  if (!speech || !texts?.total) return null;
  const offered = (code: string) => offers.find((a) => a.code === code);
  const make = offered("make_text");
  const translate = translates ? offered("translate_text") : undefined;
  const some = texts.have > 0;
  const goes = making !== undefined && making.together.done < making.together.asked;
  if (!some && !goes && make === undefined && translate === undefined && !later) return null;
  return (
    <KeepsFocus className="grid grid-cols-[fit-content(30%)_minmax(0,1fr)] gap-x-3 gap-y-2">
      <Row label={x.t("library.details.read")}>
        {some ? (
          // The pane's main press is to play it.
          <Button
            size="sm"
            variant="outline"
            onClick={() => go("transcripts", { list: { site, id } })}
          >
            <ScrollText aria-hidden />
            {x.t("transcripts.read")}
          </Button>
        ) : null}
        {make?.reach === undefined ? null : (
          <WorkingButton
            size="sm"
            variant="outline"
            icon={<AudioLines aria-hidden />}
            title={x.t("making.how")}
            press={() => act(make)}
          >
            {x.t("making.all", { count: make.reach.count })}
          </WorkingButton>
        )}
        {translate ? (
          <Chip onClick={() => acts.translate([list])}>
            <Languages aria-hidden />
            {x.t("common.asksFirst", { label: x.t("text.translate.button") })}
          </Chip>
        ) : null}
        <Later area="speech" id="makeTranscripts">
          <Chip>
            <AudioLines aria-hidden />
            {x.t("library.makeTexts")}
          </Chip>
        </Later>
        {some ? (
          <Later area="translate" id="translateTexts">
            <Chip>
              <Languages aria-hidden />
              {x.t("text.translate.button")}
            </Chip>
          </Later>
        ) : null}
        {some ? (
          <Chip onClick={() => go("transcripts", { list: { site, id }, search: true })}>
            <Search aria-hidden />
            {x.t("library.details.searchIn")}
          </Chip>
        ) : null}
        {goes ? (
          <span role="status" className="basis-full text-sm text-muted-foreground tabular-nums">
            {howMany(making)}
          </span>
        ) : null}
      </Row>
    </KeepsFocus>
  );
}

/** The first of what it holds, in its own order, each leading to its details, and the way to all of it. */
function Holds({
  list,
  items,
  open,
  onOpen,
}: {
  list: LibraryItem;
  items: ReadonlyArray<LibraryItem>;
  open: string;
  onOpen: () => void;
}) {
  const x = useText();
  const pane = useItemPane();
  return items.length === 0 ? null : (
    <Links label={x.t("library.details.holds")}>
      {items.slice(0, NAMED).map((i) => (
        <LinkLine
          key={keyOf(i.ref)}
          icon={
            i.number === undefined ? (
              <File aria-hidden />
            ) : (
              <span className="text-xs tabular-nums">{x.number(i.number)}</span>
            )
          }
          title={<bdi>{i.message}</bdi>}
          sub={<HowFar item={i} />}
          play={<PlayLine item={i} onPlay={() => playItem(i.ref, list.ref)} />}
          onClick={() => pane.show(keyOf(i.ref))}
        />
      ))}
      {items.length > NAMED ? (
        <LinkLine icon={<Layers aria-hidden />} title={open} onClick={onOpen} />
      ) : null}
    </Links>
  );
}

/** The transcripts of what it holds, which lead to their page. */
function Transcripts({ list }: { list: LibraryItem }) {
  const x = useText();
  const go = useGo();
  const speech = useReadingOn();
  const texts = useTexts(list.ref);
  const { site, id } = list.ref;
  if (!speech || !texts?.have) return null;
  return (
    <Links label={x.t("library.details.madeOfIt")}>
      <LinkLine
        icon={<ScrollText aria-hidden />}
        title={x.t("library.details.transcripts", { count: texts.have })}
        sub={x.t("transcripts.set.have", { count: texts.have, total: texts.total })}
        onClick={() => go("transcripts", { list: { site, id } })}
      />
    </Links>
  );
}
