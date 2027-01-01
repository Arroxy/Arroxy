// A playlist's page of texts: its downloaded videos in its own order, each
// with how its text begins or that it has none, one button that makes those
// that are missing, and a search through what all of them say.  It is a filter
// over what Transcripts shows (contract, `ItemWhere.list`).  A text opened
// from it lies over it and leads back to it.
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { AudioLines, Languages, Check, PanelRightOpen, Search, Share } from "lucide-react";
import { useCommand } from "@/commands/dispatch";
import { KeepsFocus } from "@/components/keeps-focus";
import { ScreenBar } from "@/components/page";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { ComingHere, Later, pill } from "@/screens/coming/ComingHere";
import { type LibraryItem, type Result, useItems, usePages } from "@/store";
import { keyOf } from "@/view/itemKey";
import { arrivedOf, makerOf, sortOf, wordOf } from "@/view/libraryEntries";
import { type At, LandedCtx, type Moment, useGo } from "@/view/nav";
import { saying } from "@/view/transcriptSearch";
import { useItemWords } from "../../library/bits";
import { Beneath, Cards, textAt, theirs, useTextMoves } from "../list/Cards";
import { useTakeOff } from "../list/TakeOff";
import { type FileOf, textFile } from "../list/TextCard";
import { useLeft } from "../room/left";
import { TextRoom } from "../room/TextRoom";
import { MakeAll, Work } from "../speech/places";
import { Steps } from "./Steps";
import { useTexts } from "./texts";
import { TranslateAll } from "./TranslateAll";

/** How long typing rests before the core is asked. */
const REST_MS = 250;
/** How near the end of what is read the open video is when more is read for the steps after it. */
const AHEAD = 10;
const inOrder = { sort: "listed", beside: theirs };

export function SetPage({
  list,
  open,
  back,
  under,
}: {
  list: NonNullable<At["list"]>;
  open: At | undefined;
  /** Goes to the page it lies over, whose name is `under`. */
  back: () => void;
  under: string;
}) {
  const x = useText();
  const go = useGo();
  const { items, read } = useItems([list]);
  const item = items[0];
  const [typed = "", setTyped] = useLeft(`list:${keyOf(list)}`, "typed", "");
  const [words, setWords] = useState(typed.trim());
  useEffect(() => {
    const id = setTimeout(() => setWords(typed.trim()), REST_MS);
    return () => clearTimeout(id);
  }, [typed]);
  const field = useRef<HTMLInputElement>(null);
  const { at: landed } = useContext(LandedCtx);
  const named = item !== undefined;
  useEffect(() => {
    if (landed.search && named) field.current?.focus();
  }, [landed, named]);
  const [moves, setMoves] = useState(0);
  const changes = `${useTextMoves()} ${moves}`;
  const held = { list: [list] };
  const all = usePages<LibraryItem, Result>(
    { _tag: "item", where: { ...held, transcript: ["kept", "none"] } },
    changes,
    inOrder,
  );
  const finding = words !== "";
  const found = usePages<LibraryItem, Result>(
    finding ? saying(words, held) : undefined,
    changes,
    inOrder,
  );
  const searching = typed.trim() !== words || (finding && found === undefined);
  const texts = useTexts(list);
  const line = { making: all?.making, actions: all?.actions ?? [] };
  const making = line.making !== undefined;
  const { takeOff, dialog } = useTakeOff(() => setMoves((n) => n + 1));

  const show = useCallback(
    (i: LibraryItem, file: FileOf, moment?: Moment) =>
      go("transcripts", {
        list,
        ...textAt(i, file),
        ...(moment === undefined ? {} : { moment }),
      }),
    [go, list],
  );
  const at =
    open?.item === undefined
      ? -1
      : (all?.records.findIndex((i) => keyOf(i.ref) === keyOf(open.item!)) ?? -1);
  const more = all?.more;
  const lies = open?.item !== undefined;
  useEffect(() => {
    // One found by its words may lie beyond what is read, so reading goes on up to it.
    if (lies && all && (at < 0 || at + AHEAD >= all.records.length)) more?.();
  }, [lies, at, all, more]);
  const step = (to: LibraryItem) => {
    const its = (all?.beside ?? []).filter(
      (r) => r.state !== "deleted" && keyOf(r.item) === keyOf(to.ref),
    );
    const file = textFile(to, its);
    if (file) show(to, file);
  };
  // Its keys, while no text lies over it.
  const enabled = () => open === undefined;
  useCommand("find", () => field.current?.focus(), { enabled });
  useCommand("pane.close", () => (typed === "" ? back() : setTyped("")), { enabled });
  const name = item?.message ?? "";
  const make = all?.actions.find((a) => a.code === "make_text");
  const allHave = texts !== undefined && texts.total > 0 && texts.have === texts.total;
  return (
    <div className="absolute inset-0 z-10 flex min-h-0 min-w-0 flex-col bg-background">
      <Beneath covered={open !== undefined}>
        <ScreenBar title={name} under={{ name: under, go: back }}>
          <span className="ms-auto flex shrink-0 pe-2">
            <ComingHere id="playlistSummary">
              <span className={pill}>
                <Share aria-hidden />
                <span className="@max-lg/bar:hidden">{x.t("transcripts.set.export")}</span>
              </span>
            </ComingHere>
          </span>
        </ScreenBar>
        <div data-ground="stage" className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-4 px-4 py-5">
            {read && item?.library === undefined ? (
              <p className="py-16 text-center text-sm text-muted-foreground">
                {x.t("library.listGone")}
              </p>
            ) : item === undefined ? null : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <About item={item} />
                  <ComingHere id="playlistSummary">
                    <span className={pill}>
                      <PanelRightOpen aria-hidden />
                      {x.t("transcripts.set.ask")}
                    </span>
                  </ComingHere>
                </div>
                <div className="relative">
                  <Search
                    aria-hidden
                    className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                  />
                  <Input
                    ref={field}
                    type="search"
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    aria-label={x.t("transcripts.search")}
                    placeholder={x.t("transcripts.set.search", {
                      count: all?.total ?? 0,
                      word: wordOf(item),
                    })}
                    className="ps-9"
                  />
                </div>
                <KeepsFocus className="flex flex-col gap-4 empty:hidden">
                  <Work of={line} />
                  <div className="flex flex-col items-start gap-2 empty:hidden">
                    {allHave ? (
                      <p className="flex items-center gap-2 text-sm">
                        <Check aria-hidden className="size-4 text-success" />
                        {x.t("transcripts.set.allHave", { count: texts.total })}
                      </p>
                    ) : null}
                    <div className="flex flex-wrap gap-2 empty:hidden">
                      {allHave ? null : <MakeAll action={make} going={making} />}
                      <TranslateAll
                        action={all?.actions.find((a) => a.code === "translate_text")}
                        every={allHave}
                      />
                      {allHave ? null : (
                        <Later area="speech" id="makeTranscripts">
                          <span className={pill}>
                            <AudioLines aria-hidden />
                            {x.t("library.makeTexts")}
                          </span>
                        </Later>
                      )}
                      <Later area="translate" id="translateTexts">
                        <span className={pill}>
                          <Languages aria-hidden />
                          {x.t("text.translate.button")}
                        </span>
                      </Later>
                    </div>
                    {allHave || making || make === undefined ? null : (
                      <p className="text-xs text-muted-foreground">{x.t("making.how")}</p>
                    )}
                  </div>
                </KeepsFocus>
                {finding || searching ? (
                  <p className="flex min-h-5 items-center gap-2 px-1 text-sm" aria-live="polite">
                    {searching ? (
                      <>
                        <Spinner />
                        {x.t("transcripts.searching")}
                      </>
                    ) : found === null ? (
                      x.t("transcripts.unread")
                    ) : found?.total === 0 ? (
                      x.t("transcripts.noMatch", { words })
                    ) : (
                      x.t("transcripts.found", { count: found?.total ?? 0 })
                    )}
                  </p>
                ) : null}
                {finding ? (
                  found ? (
                    <Cards
                      read={found}
                      words={words}
                      shown={undefined}
                      open={show}
                      takeOff={takeOff}
                      across={1}
                      inList
                    />
                  ) : null
                ) : all === null ? (
                  <p className="text-sm text-muted-foreground">{x.t("transcripts.unread")}</p>
                ) : all?.total === 0 ? (
                  <p className="py-10 text-center text-sm text-muted-foreground">
                    {x.t("transcripts.set.none")}
                  </p>
                ) : all ? (
                  <Cards
                    read={all}
                    words={undefined}
                    shown={undefined}
                    open={show}
                    takeOff={takeOff}
                    across={1}
                    inList
                  />
                ) : null}
              </>
            )}
          </div>
        </div>
        {dialog}
      </Beneath>
      {open === undefined ? null : (
        <TextRoom
          at={open}
          back={() => go("transcripts", { list })}
          gone={() => go("transcripts", { list })}
          under={name}
          steps={
            all && at >= 0 ? (
              <Steps items={all.records} at={at} total={all.total} open={step} />
            ) : null
          }
        />
      )}
    </div>
  );
}

/** What it is, whose, and how much of it is here. */
function About({ item }: { item: LibraryItem }) {
  const x = useText();
  const { count } = useItemWords();
  const { have, all } = arrivedOf(item);
  return (
    <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
      {x.joined([
        x.t(`library.sort.${sortOf(item)}`),
        makerOf(item),
        have < all
          ? x.t("library.thingsOf", { count: x.number(have), total: all, word: wordOf(item) })
          : count(item, have),
      ])}
    </p>
  );
}
