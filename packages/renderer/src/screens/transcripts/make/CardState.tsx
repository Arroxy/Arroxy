// On a video's card in Transcripts: how the work on its transcript stands.
// The list isn't watched, so what the card's own record says is as of the
// list's last read; the one being made now is the queue's to say, and only
// its card draws again as it goes on.
import { Hourglass, Languages, TriangleAlert } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { type LibraryItem, useOfQueue } from "@/store";
import { goesOn, idOf, speechOn, useWorkWords, waits, type Work } from "./words";

type Its = NonNullable<ReturnType<typeof speechOn>>;

/** Hundreds scroll by, so a card with no work on it neither listens to the queue nor reads any words. */
export function CardState({ item }: { item: LibraryItem }) {
  const its = speechOn(item);
  return its === undefined || its.work.why === "stopped" ? null : <Stands its={its} />;
}

function Stands({ its }: { its: Its }) {
  const words = useWorkWords();
  const now = useOfQueue((q) => {
    const n = q.makingText?.now;
    return n?.work.does === "speech" && idOf(n.of) === idOf(its.of) ? n.work : undefined;
  });
  const kept: Work = its.work;
  const goes = useOfQueue((q) => {
    const all = q.makingText;
    // One that waits for its language may be in no count (contract, `together`).
    return kept.state === "language_needed"
      ? all?.languageNeeded !== undefined
      : all !== undefined && all.together.done < all.together.asked;
  });
  // Its turn is over, or a Stop came, and the list wasn't read since.
  const over =
    goesOn(kept) && (!goes || kept.state === "writing" || kept.state === "getting_model");
  // Sites answer without the list being read again, so of one that was being asked only its wait is sure.
  const work =
    now ??
    (over
      ? undefined
      : kept.state === "asking_site"
        ? { ...kept, state: "waiting" as const }
        : kept);
  if (work === undefined) return null;
  const Icon =
    work.state === "unwritten"
      ? TriangleAlert
      : work.state === "language_needed"
        ? Languages
        : waits(work)
          ? Hourglass
          : undefined;
  return (
    <p className="flex items-start gap-1.5 px-2 pb-1 text-xs text-muted-foreground tabular-nums">
      {Icon === undefined ? (
        <Spinner aria-hidden className="mt-0.5 size-3 shrink-0" />
      ) : (
        <Icon
          aria-hidden
          className={
            Icon === Hourglass ? "mt-0.5 size-3 shrink-0" : "mt-0.5 size-3 shrink-0 text-warning"
          }
        />
      )}
      <span className="min-w-0">{words(work)}</span>
    </p>
  );
}
