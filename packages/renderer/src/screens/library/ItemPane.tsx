// A Library entry's details in the side pane, by its key or by one of its
// files: a list's are ListDetails.tsx's, a thing's ThingDetails.tsx's.
import { useEffect, useRef, useState } from "react";
import { Pane } from "@/components/pane";
import { useText } from "@/i18n";
import { DetailsReading } from "@/screens/details/TaskDetails";
import { TranscriptPane } from "@/screens/transcripts/TranscriptPane";
import { type LibraryItem, useItems, useResultNow } from "@/store";
import { itemOfKey, keyOf } from "@/view/itemKey";
import { isList, useLibraryOn } from "@/view/libraryEntries";
import { type At, documentShown, itemPaneShows } from "@/view/nav";
import { leaveDocument } from "./BesideFiles";
import { ListDetails } from "./ListDetails";
import { PdfPane } from "./pdf/PdfPane";
import { ThingDetails } from "./ThingDetails";
import { useItemActs } from "./useItemActs";

export function ItemPane({ of, onClose }: { of: string; onClose: () => void }) {
  // Another thing opened while a write was on its way stays.
  return <Details of={of} onLeft={() => itemPaneShows(of) && onClose()} onClose={onClose} />;
}

/** The file whose transcript the details open on, by its result or as one of the person's own, and the go that led there: each new one shows it, at its moment. */
export type Found = Pick<At, "result" | "own"> & { readonly at: At };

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
  const reads = documentShown.use();
  if (reads?.of === of)
    return (
      <PdfPane key={reads.file.ref.id} file={reads.file} onBack={leaveDocument} onClose={onClose} />
    );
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
