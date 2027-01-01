// What a press on a play button asks for, from wherever it stands: the window's
// one starter (PlayingOn.tsx) finds the file and plays it.
import { shared } from "@/lib/shared";

type Key = { readonly site: string; readonly id: string };
export interface Asked {
  /** The thing to play; without one, the part of `list` to go on with, or its first. */
  readonly item?: Key;
  /** The list it is played in, whose next part follows it. */
  readonly list?: Key;
  /** Its details come beside the Library too, as they did of the part before it. */
  readonly shows: boolean;
  /** The person pressed Play: the page of `list` opens, with all it holds beside the part that plays. */
  readonly opens?: boolean;
  /** The person asked for it, so the focus goes to the player in its details, whose keys work at once. */
  readonly focuses?: boolean;
}
export const asked = shared<Asked | undefined>(undefined);

// A record's ref, as its caller has it, has its type too, which no filter takes.
const keyIn = ({ site, id }: Key): Key => ({ site, id });
/** Plays one thing; in a list, the list's page opens with it, and the rest of it follows. */
export const playItem = (item: Key, list?: Key) =>
  asked.set({
    item: keyIn(item),
    ...(list === undefined ? {} : { list: keyIn(list), opens: true }),
    shows: true,
    focuses: true,
  });
/** Goes on with a list, on its page: with the part the person stopped in, the next, or the first. */
export const playList = (list: Key) =>
  asked.set({ list: keyIn(list), shows: true, opens: true, focuses: true });
/** Plays another part of a list in the place of the one that plays; `shows` and `focuses` as in `Asked`. */
export const playNext = (list: Key, item: Key, shows: boolean, focuses = false) =>
  asked.set({ item: keyIn(item), list: keyIn(list), shows, focuses });
