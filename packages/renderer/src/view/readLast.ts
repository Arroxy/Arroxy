// What the person read last, as the core keeps it (contract, `ItemWhere.read`):
// its writes move no record, so whoever shows it reads it again as `useReadMoves` moves.
import { shared } from "@/lib/shared";
import { type FileOwner, useStoreNow } from "@/store";

const moves = shared(0);
export const useReadMoves = moves.use;
/** One was opened, left somewhere or taken off. */
export const readMoved = (): void => moves.set(moves.get() + 1);

/** Notes that the text of `of` was opened, or, `is` false, takes it off what was read last. */
export function useNoteRead(): (of: FileOwner, is: boolean) => void {
  const now = useStoreNow();
  return (of, is) =>
    void now()
      .readText(of, is)
      .then(readMoved, () => {});
}
