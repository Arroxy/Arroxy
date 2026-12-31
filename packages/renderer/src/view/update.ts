// The update the core offers, as every place that shows it reads it: the bar
// and the sidebar's item (components/update-bar.tsx) and Settings, Updates
// and tools.
import { useEffect, useState } from "react";
import { useText } from "@/i18n";
import { type NotesRead, useStore } from "@/store";

/** The update's notices, which its bar and Settings show in place of a line of Downloads. */
export const isUpdateNotice = (n: { readonly code: string }) =>
  n.code === "update_available" || n.code === "update_not_downloaded";

/** The offered update and where it stands; undefined while there is none. */
export function useUpdate() {
  const { queue, shell } = useStore();
  const u = queue.update;
  if (u === undefined) return undefined;
  const failure = queue.notices.find((n) => n.code === "update_not_downloaded");
  const state =
    u.state === "downloading" || u.state === "ready" || u.state === "saved"
      ? u.state
      : failure !== undefined
        ? ("failed" as const)
        : // A state a newer core sends too: that a newer version is out.
          ("offered" as const);
  const offered = (...codes: ReadonlyArray<string>) =>
    codes.flatMap((code) => queue.actions.find((a) => a.code === code) ?? []);
  // The portable version's two ways to a newer Arroxy, neither an update of itself.
  const ways = offered("switch_to_installed", "download_new_file");
  const next =
    state === "ready"
      ? shell
        ? offered("restart_to_update", "restart_to_install")
        : []
      : state === "downloading"
        ? offered("cancel_update")
        : state === "saved"
          ? shell
            ? offered("show_folder")
            : []
          : [...offered("update"), ...ways];
  return {
    ...u,
    state,
    /** Whether it is there to take, not downloading, failed or saved, so a button of it may tell what it brings. */
    toTake: state === "offered" || state === "ready",
    /** Why its last download ended without a copy. */
    failure,
    /** The core's notice of it, a failure's in place of the offer's, until its Dismiss in any client ends it for this version. */
    notice: queue.notices.find(
      (n) => isUpdateNotice(n) && n.actions.some((a) => a.code === "dismiss"),
    ),
    /** Windows' portable version, which never updates itself. */
    portable: queue.portable === true,
    /** The person updates by steps the core gives, such as a command: there is no `next`. */
    byHand: u.how.code === "steps" && queue.portable !== true,
    /** What comes next, as the core offers it, the first most likely; a browser window can't restart the app. */
    next,
    /** The portable version's other way, while one is taken. */
    others: ways.filter((a) => !next.includes(a)),
  };
}
export type Update = NonNullable<ReturnType<typeof useUpdate>>;

/** What the offered update brings, as the core's notes carry it. */
export type Offered = NonNullable<NotesRead["offered"]>;

/**
 * The offered update's own notes: "loading" until the core has answered, and "failed" where it
 * couldn't give them.  `read` asks again, as they are shown: the core tries a page it couldn't
 * read once more, and a page may be edited after its release, which changes nothing the window
 * hears of.  Notes already in hand stay while they are read anew.
 */
export function useOffered(): readonly [Offered | "loading" | "failed", () => void] {
  const s = useStore();
  const version = s.queue.update?.version;
  const [got, setGot] = useState<{ readonly version: string; readonly offered?: Offered }>();
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (version === undefined) return;
    let live = true;
    // They are English whatever the language asked.
    s.notes("en", true).then(
      ({ offered }) =>
        live && setGot({ version, ...(offered?.version === version ? { offered } : {}) }),
      () => live && setGot((had) => (had?.version === version ? had : { version })),
    );
    return () => {
      live = false;
    };
    // The store's identity changes with every record it holds.
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- read for each version offered and each time they are shown
  }, [version, round]);
  const read = () => {
    setGot((had) => (had?.offered === undefined ? undefined : had));
    setRound((n) => n + 1);
  };
  return [
    got === undefined || got.version !== version ? "loading" : (got.offered ?? "failed"),
    read,
  ];
}

/** Where the offered update stands, in a sentence; the portable version's own where it is no update of it. */
export function useUpdateLine() {
  const { shell } = useStore();
  const x = useText();
  return (u: Update) =>
    u.state === "saved"
      ? x.t(shell ? "update.saved" : "update.savedThere", { version: u.version })
      : x.t(`settings.update.${u.byHand ? "steps" : u.state === "failed" ? "offered" : u.state}`, {
          version: u.version,
        });
}
