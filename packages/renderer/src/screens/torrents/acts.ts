// What a person does to torrents from their list: each verb the one the core
// offers on them, sent for all of them at once.
import type { useText } from "@/i18n";
import { useSame } from "@/lib/same";
import { type Action, type EditItem, type Torrent, useStoreNow, useTorrents } from "@/store";
import { useAct, useReveal } from "@/view/action";
import { unsaved, unsavedToast } from "@/view/refused";
import { useRunner } from "@/view/run";
import { type LinePlace, movedInLine } from "@arroxy/client/torrentLine";
import { magnetOf } from "@/view/torrentParts";
import { offered, offeredOn } from "@/view/torrents";
import { useSorting } from "./sorting";

/** How a torrent may download, each on or off. */
export const ways = ["inOrder", "endsFirst", "first", "superSeed"] as const;
export type Way = (typeof ways)[number];
/** The text each goes by; what it is for is under the same key with `Hint`. */
export const wayText = {
  inOrder: "torrents.add.inOrder",
  endsFirst: "torrents.add.endsFirst",
  first: "torrents.limits.first",
  superSeed: "torrents.limits.superSeed",
} as const satisfies Record<Way, string>;

/** What of torrents can be copied. */
export const copied = ["name", "magnet", "hash", "folder"] as const;
export type Copied = (typeof copied)[number];

/**
 * `choose`: shows where the files are picked of one that waits for it; `limits`: the limits of
 * one, or asks for those of several; `peers`: asks whom one is to connect to.
 */
export function useTorrentActs(
  choose: (id: string) => void,
  limits: (ts: ReadonlyArray<Torrent>) => void,
  peers: (t: Torrent) => void,
) {
  const act = useAct();
  const now = useStoreNow();
  const reveal = useReveal();
  const { run: runOrAsk, runAsking, dialog } = useRunner(() => {});
  const reachOf = (ts: ReadonlyArray<Torrent>, a: { action: Action; count: number }) =>
    [
      { ...a.action, reach: { count: a.count } } as Action,
      // Which one it is, also where the others picked don't offer it.
      { what: a.count === 1 ? ts.find((t) => offered(t, a.action.code))?.message : undefined },
    ] as const;
  const run = async (ts: ReadonlyArray<Torrent>, code: string) => {
    const a = offeredOn(ts, code);
    if (a === undefined) return;
    if (a.action.confirm) {
      const [asked, reached] = reachOf(ts, a);
      return void runOrAsk(asked, undefined, reached);
    }
    const r = await act(a.action);
    const gone = r?.results.filter((k) => k.outcome === "removed").length ?? 0;
    const saved = (r?.results ?? [])
      .flatMap((k) => k.notices)
      .flatMap((n) =>
        n.code === "file_saved" ? [(n.params as { readonly path: string }).path] : [],
      );
    if (saved[0] !== undefined)
      now().toast({
        key: "torrents.saved",
        values: { count: saved.length, name: saved[0].split(/[\\/]/).at(-1)! },
        actions: [{ code: "show_folder", message: "", params: { path: saved[0] } }],
      });
    // Nothing else says that the files are still there.
    if (code === "remove_torrent" && gone > 0)
      now().toast({ key: "torrents.removed", values: { count: gone } });
  };
  const sorting = useSorting();
  const all = useTorrents() ?? [];
  const put = async (ts: ReadonlyArray<Torrent>, patch: Record<string, unknown>) => {
    if (ts.length === 0) return;
    const edit = ts.map((t) => ({ ref: t.ref, patch })) as unknown as ReadonlyArray<EditItem>;
    const no = await unsaved(now().edit(edit));
    if (no) now().toast(unsavedToast(no));
  };
  const acts = useSame({
    ...sorting.acts,
    run,
    /** Takes them off the list once the person says so: for a key, which one stray press runs. */
    removeAsking: (ts: ReadonlyArray<Torrent>) => {
      const a = offeredOn(ts, "remove_torrent");
      if (a !== undefined) runAsking(...reachOf(ts, a));
    },
    choose: (t: Torrent) => choose(t.ref.id),
    limits,
    peers,
    /** Somewhere in the line of those that wait. */
    line: (ts: ReadonlyArray<Torrent>, to: LinePlace) =>
      put(movedInLine(ts, to, all), { line: to }),
    /** One of the ways it downloads, on for all of them or off. */
    way: (ts: ReadonlyArray<Torrent>, key: Way, on: boolean) =>
      put(ts, { [key]: on ? true : null }),
    /** One a line. */
    copy: async (ts: ReadonlyArray<Torrent>, what: Copied) => {
      try {
        const lines = await Promise.all(
          ts.map(async (t) => {
            switch (what) {
              case "name":
                return t.message;
              case "hash":
                return t.hashes.v1 ?? t.hashes.v2;
              case "folder":
                return t.folder;
              case "magnet": {
                // A list of them leaves the trackers out.
                // One that went meanwhile leaves the rest.
                const whole = await now()
                  .getTorrent(t.ref.id)
                  .catch(() => undefined);
                return whole && magnetOf(whole);
              }
            }
          }),
        );
        await navigator.clipboard.writeText(
          [...new Set(lines.filter((l) => l !== undefined))].join("\n"),
        );
        now().toast({ key: "agents.copied" });
      } catch {
        now().toast({ key: "agents.notCopied" });
      }
    },
    /** Its own folder or its only file, where anything of it is there; else where it goes. */
    reveal: async (t: Torrent) => {
      const whole = await now()
        .getTorrent(t.ref.id)
        .catch(() => undefined);
      await reveal(whole?.lies?.at ?? t.folder);
    },
  });
  return { acts, dialog, sortingDialog: sorting.dialog };
}
/** The words of an act on `ts`, with how many of them it is for where that isn't all. */
export const labelOn = (
  x: ReturnType<typeof useText>,
  ts: ReadonlyArray<Torrent>,
  a: { readonly action: Action; readonly count: number },
) =>
  a.count === ts.length
    ? x.action(a.action)
    : x.t("torrents.some", { label: x.action(a.action), count: x.number(a.count) });
export type TorrentActs = ReturnType<typeof useTorrentActs>["acts"];
