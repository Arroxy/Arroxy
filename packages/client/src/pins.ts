// Which choices stand pinned at the top of a choice editor.  The core keeps
// only what the person changed (the setting `pinned_choices`), and an editor
// starts with the everyday choices of what the download makes, so those can
// follow the download and grow in a later version for everyone.
import { everydayChoices, type Key } from "./choices.ts";

/** What the person changed, as the setting holds it; undefined while they changed nothing. */
export type Pins =
  | {
      readonly pinned?: ReadonlyArray<string> | undefined;
      readonly unpinned?: ReadonlyArray<string> | undefined;
    }
  | undefined;

/**
 * The choices pinned for downloads that make `kind`, in order: the starting
 * ones, then those the person pinned, as they pinned them.  One a newer core
 * knows and this client doesn't is among them; a client shows no row for it.
 */
export const pinnedFor = (kind: unknown, pins: Pins): ReadonlyArray<Key> => {
  const starting = everydayChoices(kind).filter((k) => !pins?.unpinned?.includes(k));
  const added = (pins?.pinned ?? []).filter((k) => !starting.includes(k as Key));
  return [...starting, ...(added as ReadonlyArray<Key>)];
};

const whereSubtitlesGo: ReadonlyArray<string> = [
  "extras.subtitles",
  "embed.subtitles",
  "extras.subtitleText",
];

/**
 * The setting's value once `choice` is pinned or unpinned in the editor of
 * downloads that make `kind`.  It holds everywhere: one pinned while editing
 * a video is pinned for audio too.  Unpinning one the person had pinned only
 * takes that back, so another kind that starts with it keeps it.  The three
 * choices that say where subtitles go are one pin, as they are one row.
 */
export const withPin = (
  pins: Pins,
  { choice, on, kind }: { readonly choice: Key; readonly on: boolean; readonly kind: unknown },
): NonNullable<Pins> => {
  const starts = everydayChoices(kind).includes(choice);
  const same = (k: string) =>
    k === choice || (whereSubtitlesGo.includes(k) && whereSubtitlesGo.includes(choice));
  const pinned = (pins?.pinned ?? []).filter((k) => !same(k));
  const unpinned = (pins?.unpinned ?? []).filter((k) => !same(k));
  return on
    ? { pinned: starts ? pinned : [...pinned, choice], unpinned }
    : { pinned, unpinned: starts ? [...unpinned, choice] : unpinned };
};
