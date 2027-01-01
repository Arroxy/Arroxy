// The file whose text is open, as its records say it now.
import { useMemo } from "react";
import { type Action, type LibraryItem, type Result, useItems, useResultNow } from "@/store";
import type { At } from "@/view/nav";
import type { OpenFile } from "./room";

/** Undefined while it is read, null once it is gone. */
export function useOpenFile(at: At): OpenFile | null | undefined {
  const result = useResultNow(at.result);
  const key = at.item;
  const { items, read } = useItems(key === undefined ? [] : [key]);
  // Until the thing now asked for is read, `items` still holds the one before.
  const item = items.find(({ ref }) => ref.site === key?.site && ref.id === key.id);
  return useMemo(() => {
    if (key === undefined) return null;
    if (at.own !== undefined) return item === undefined ? (read ? null : undefined) : own(item, at);
    return result === undefined ? undefined : result === null ? null : download(result, at);
  }, [key, at, item, read, result]);
}

const download = (result: Result, at: At): OpenFile | null =>
  result.state === "deleted"
    ? null
    : {
        of: { _tag: "result", id: result.ref.id },
        item: at.item!,
        title: result.message,
        revision: result.revision,
        path: result.files.find((f) => f.output === "media")?.path,
        plays: result.kind === "video" || result.kind === "audio",
        sounds: result.formats.some((f) => f.formats.some((k) => k.audioCodec !== undefined)),
        state: result.state,
        texts: result.transcripts ?? [],
        actions: result.actions,
        result,
        task: result.task?.id,
        making: result.makingText,
      };

const own = (item: LibraryItem, at: At): OpenFile | null => {
  const file = item.found?.find((f) => f.ref.id === at.own);
  if (file === undefined) return null;
  // What the core offers on the text of a thing's own file stands among the
  // thing's actions, each naming the file it is for.
  const its = (a: Action) =>
    JSON.stringify((a.call as { readonly batch?: unknown } | undefined)?.batch ?? "").includes(
      `"${file.ref.id}"`,
    );
  return {
    of: { _tag: "found_file", id: file.ref.id },
    item: at.item!,
    title: item.message,
    // Its thing's own revision counts what a person writes, no text made of it.
    revision: JSON.stringify(file.transcripts ?? []),
    path: file.path,
    plays: file.kind === "video" || file.kind === "audio",
    sounds: file.arrived.audioCodec !== undefined,
    state: file.state,
    texts: file.transcripts ?? [],
    actions: [...file.actions, ...item.actions.filter(its)],
    result: undefined,
    task: undefined,
    making: item.makingText?.flatMap((m) =>
      typeof m.of === "object" && "id" in m.of && m.of.id === file.ref.id ? [m.work] : [],
    ),
  };
};
