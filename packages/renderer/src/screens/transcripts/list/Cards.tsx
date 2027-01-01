// What the pages of Transcripts share: their things as cards, what moves
// when they are to be read again, and how one page lies under another.
import { type ReactNode, useLayoutEffect, useMemo, useRef } from "react";
import { OnSight } from "@/components/on-sight";
import { CardsInSight } from "@/components/rows-in-sight";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import {
  type Action,
  type LibraryItem,
  type Pages,
  type Result,
  useCounts,
  useOwnFolders,
  useStore,
} from "@/store";
import { keyOf } from "@/view/itemKey";
import type { At } from "@/view/nav";
import { useMakingMoves } from "../make/words";
import { type FileOf, type Open, TextCard } from "./TextCard";

/** The downloads of a page's things, whose rows say what they have, lack or are getting. */
export const theirs = (page: ReadonlyArray<LibraryItem>) => ({
  _tag: "result",
  where: { item: page.map((i) => ({ site: i.ref.site, id: i.ref.id })) },
});
export type Found = Pages<LibraryItem, Result>;
const filesWith = { _tag: "result", where: { transcript: true } };
const filesWithout = { _tag: "result", where: { transcript: false } };

/** Where a file's text opens. */
export const textAt = ({ ref: { site, id } }: LibraryItem, file: FileOf): At => ({
  item: { site, id },
  ...("own" in file
    ? { own: file.own }
    : {
        result: file.result.ref.id,
        ...(file.result.task === undefined ? {} : { task: file.result.task.id }),
      }),
  tab: "transcript",
});

/**
 * What moves as a transcript comes or a file goes, of a video with another one too, or of one
 * gone from Downloads: the lists aren't watched, since a watch of a set sends all of it.
 */
export function useTextMoves(): string {
  const folders = useOwnFolders();
  const having = useCounts(filesWith, "state");
  const lacking = useCounts(filesWithout, "state");
  const queue = useStore().queue;
  const making = useMakingMoves();
  const going = queue.gettingText?.count ?? 0;
  return JSON.stringify([having, lacking, going, making, folders?.map((f) => f.revision)]);
}

/** A page that stays as it was while another one covers it; the keyboard then goes on from what led there. */
export function Beneath({ covered, children }: { covered: boolean; children: ReactNode }) {
  const page = useRef<HTMLDivElement>(null);
  const from = useRef<{ readonly at: Element | null; readonly card: string | null }>(null);
  useLayoutEffect(() => {
    if (covered) return;
    const { at, card } = from.current ?? {};
    from.current = null;
    // A card that moved meanwhile, as the one read last does, is another element by now.
    const to = at?.isConnected
      ? at
      : card &&
        page.current
          ?.querySelector(`article[aria-label="${CSS.escape(card)}"]`)
          ?.querySelector("button");
    if (to instanceof HTMLElement) to.focus({ preventScroll: true });
  }, [covered]);
  return (
    <div
      ref={page}
      inert={covered}
      // Not `invisible`, which a row's own transition would hold for a moment, out of the focus's reach.
      className={cn("flex min-h-0 min-w-0 flex-1 flex-col", covered && "opacity-0")}
      onClickCapture={() => {
        const at = document.activeElement;
        from.current = { at, card: at?.closest("article")?.getAttribute("aria-label") ?? null };
      }}
    >
      {children}
    </div>
  );
}

/** A page of things as cards, `across` of them side by side, or, `inList`, a playlist's as rows; the next page is read as its end comes near. */
export function Cards({
  read: { records, beside, more },
  words,
  shown,
  open,
  takeOff,
  across,
  inList = false,
}: {
  read: Found;
  words: string | undefined;
  shown: At["item"];
  open: Open;
  takeOff: (a: Action) => void;
  across: number;
  inList?: boolean;
}) {
  const x = useText();
  const before = useRef<ReadonlyMap<string, ReadonlyArray<Result>>>(new Map());
  const byKey = useMemo(() => {
    const rows = new Map(
      records.map((item) => [keyOf(item.ref), { item, results: [] as Array<Result> }]),
    );
    for (const r of beside) if (r.state !== "deleted") rows.get(keyOf(r.item))?.results.push(r);
    // The same downloads are the same list, so that a page more redraws none of the cards before it.
    const same = new Map<string, ReadonlyArray<Result>>();
    const out = new Map<string, { item: LibraryItem; results: ReadonlyArray<Result> }>();
    for (const [key, { item, results }] of rows) {
      const was = before.current.get(key);
      const now =
        was?.length === results.length && was.every((r, i) => r === results[i]) ? was : results;
      same.set(key, now);
      out.set(key, { item, results: now });
    }
    before.current = same;
    return out;
  }, [records, beside]);
  const keys = useMemo(() => [...byKey.keys()], [byKey]);
  const current = shown && keyOf(shown);
  if (keys.length === 0) return null;
  return (
    <div>
      <CardsInSight
        label={x.t("nav.transcripts")}
        keys={keys}
        current={current}
        across={across}
        card={(key) => (
          <TextCard
            {...byKey.get(key)!}
            words={words}
            shown={key === current}
            open={open}
            takeOff={takeOff}
            inList={inList}
          />
        )}
      />
      {more ? <OnSight onSight={more} /> : null}
    </div>
  );
}
