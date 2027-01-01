// How far things and lists were played, as the core keeps it: a place moves no
// record (contract, `played` and `progress`), so what follows records would
// show a list's ticks and its count as they were.  Whoever leaves a place or
// marks something says so here, and whatever shows it then asks the core
// again, all that shows together, and reads that first.
import { useEffect } from "react";
import { shared } from "@/lib/shared";
import { type LibraryItem, type PlayedNow, type Store, useStoreNow } from "@/store";
import { keyOf } from "./itemKey";
import { isList } from "./libraryEntries";

type Key = { readonly site: string; readonly id: string };
/** What the core said, with how many places had moved as it was asked. */
interface Noted {
  readonly now: PlayedNow;
  readonly at: number;
}
const noted = shared<ReadonlyMap<string, Noted>>(new Map());
/** How many places had moved as a list's count last could, and a thing's place by what is no name of it, its list's mark. */
const moved = shared({ lists: 0, things: 0 });
let moves = 0;

let asked = new Map<string, Key>();
/** Asks of all that is named within a turn at once. */
const ask = (now: () => Store, { site, id }: Key) => {
  if (asked.size === 0)
    setTimeout(() => {
      const keys = [...asked.values()];
      asked = new Map();
      const at = moves;
      now()
        .playedNow(keys)
        .then(
          (said) =>
            noted.set(
              new Map([
                ...noted.get(),
                ...said.map((n) => [keyOf(n.ref), { now: n, at }] as const),
              ]),
            ),
          // Asked again as the next place moves.
          () => {},
        );
    });
  asked.set(keyOf({ site, id }), { site, id });
};

/** The place of these moved, or they were marked; `all`: lists are among them, and so all that those hold. */
export const notePlayed = (now: () => Store, those: ReadonlyArray<Key>, all: boolean): void => {
  moves += 1;
  moved.set({ lists: moves, things: all ? moves : moved.get().things });
  for (const key of those) ask(now, key);
};

/** Its place and, of a list, how much of it was played, as they are now. */
export const usePlayedTo = (
  item: Pick<LibraryItem, "ref" | "revision" | "played" | "progress" | "list">,
): Pick<LibraryItem, "played" | "progress"> => {
  const now = useStoreNow();
  const key = keyOf(item.ref);
  const { lists, things } = moved.use();
  const due = isList(item) ? lists : things;
  const note = noted.use().get(key);
  const at = note?.at ?? 0;
  useEffect(() => {
    if (at < due) ask(now, item.ref);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for `item`
  }, [key, at, due]);
  // A record of another revision was sent since, with what it says now.
  return note?.now.revision === item.revision ? note.now : item;
};
