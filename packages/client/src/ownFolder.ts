// How a folder of the person's own in the Library stands, in words every
// client says alike.
import type { Read } from "@arroxy/contract/codec";
import type { OwnFolderRecord } from "@arroxy/contract/records";
import { codeKey, type Translate } from "./text.ts";

type Folder = Pick<
  Read<typeof OwnFolderRecord>,
  | "driveAway"
  | "state"
  | "synced"
  | "lastSync"
  | "toRead"
  | "subtitlesToRead"
  | "notFound"
  | "unreadable"
  | "trouble"
>;

/**
 * What goes on with the folder, else what keeps it from being whole
 * (`strong`), else what its last sync found, each a few words to join on a
 * line.  `time` words when it was synced.
 */
export const folderStanding = (
  t: Translate,
  f: Folder,
  time: (iso: string) => string,
): ReadonlyArray<{ readonly text: string; readonly strong?: true }> => {
  const say = (key: string, values?: { readonly [param: string]: unknown }) => ({
    text: t(codeKey("own_folder", key), { ...values, defaultValue: key }),
  });
  const some = (key: string, count: number | undefined) =>
    count === undefined || count === 0 ? [] : [say(key, { count })];
  const left = f.subtitlesToRead;
  if (f.driveAway) return [{ ...say("away"), strong: true }];
  if (f.state === "looking") return [say(f.synced === undefined ? "first" : "looking")];
  if (f.state === "reading") return [say("reading", { count: f.toRead })];
  if (f.state === "stopped") return [say("stopped"), ...some("subtitlesLeft", left)];
  const { trouble } = f;
  if (trouble?.code === "not_there") return [{ ...say("gone"), strong: true }];
  if (trouble?.code === "failed") return [{ ...say("failed"), strong: true }];
  // Its drive left as it was read, and is back.
  if (trouble?.code === "drive_away" || f.toRead > 0) return [say("cutShort")];
  return [
    ...(f.synced === undefined ? [] : [say("synced", { when: time(f.synced) })]),
    ...(f.lastSync.new + f.lastSync.changed === 0 ? [say("nothingNew")] : []),
    ...some("new", f.lastSync.new),
    ...some("changed", f.lastSync.changed),
    ...some("notFound", f.notFound),
    ...some("unreadable", f.unreadable),
    ...some("unseen", trouble?.unread?.length),
    ...some("drives", trouble?.drives?.length),
    ...some("subtitles", left),
  ];
};
