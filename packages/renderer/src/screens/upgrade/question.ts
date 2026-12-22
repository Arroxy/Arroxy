// The import's question as the window asks it, for first start's step and
// the pane beside the queue: read, its boxes ticked, and answered.

import { useEffect, useState } from "react";
import { useText } from "@/i18n";
import { type ImportRead, useStore } from "@/store";

export type Group = ImportRead["groups"][number]["group"];
type Loaded =
  | { readonly _tag: "loading" }
  | { readonly _tag: "gone" }
  | { readonly _tag: "failed" }
  | { readonly _tag: "ready"; readonly record: ImportRead };

// Sign-ins come over only through the app, on the computer they are on, so
// any other window leaves them out, or the core would refuse its answer.
export const SIGN_INS: Group = "explore_sign_ins";

/**
 * The question and what is ticked, read anew when `active` starts and on
 * `retry`; `gone` once it is answered.  Every box starts ticked, since the
 * person came from old Arroxy and unticks what should stay behind, but one
 * the core says starts empty.  `answer` sends what is ticked, or nothing for
 * `fresh`, and calls `onAnswered` once the core took it.
 */
export function useImportQuestion(active: boolean, onAnswered: () => void = () => {}) {
  const s = useStore();
  const x = useText();
  const [loaded, setLoaded] = useState<Loaded>({ _tag: "loading" });
  const [groups, setGroups] = useState<ReadonlySet<Group>>(new Set());
  const [profiles, setProfiles] = useState<ReadonlySet<string>>(new Set());
  const [sending, setSending] = useState(false);
  const [round, setRound] = useState(0);
  const inApp = s.shell !== undefined;
  useEffect(() => {
    if (!active) return;
    let live = true;
    s.importQuestion().then(
      (record) => {
        if (!live) return;
        if (record === undefined || record.answered === true) return setLoaded({ _tag: "gone" });
        setLoaded({ _tag: "ready", record });
        setGroups(
          new Set(
            record.groups
              .filter((g) => g.unticked !== true && (inApp || g.group !== SIGN_INS))
              .map((g) => g.group),
          ),
        );
        setProfiles(new Set(record.profiles.map((p) => p.id)));
      },
      () => live && setLoaded({ _tag: "failed" }),
    );
    return () => {
      live = false;
    };
    // The store's identity changes with every record it holds, so with `s`
    // here the boxes were ticked again on each change, whatever was unticked.
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- read on opening and on Try again
  }, [active, round]);
  const send = (ticked: { groups: ReadonlyArray<Group>; profiles: ReadonlyArray<string> }) => {
    setSending(true);
    // The groups the core listed, a newer core's own among them, which it takes back.
    const patch = ticked as { groups: ReadonlyArray<never>; profiles: ReadonlyArray<string> };
    s.edit([{ ref: { _tag: "import" }, patch }]).then(
      (r) => {
        setSending(false);
        const result = r.results[0];
        if (result?.outcome === "changed") return onAnswered();
        const skip = result?.skipped[0];
        s.toast(
          skip === undefined
            ? { key: "upgradeImport.notAnswered" }
            : { key: "upgradeImport.notAnsweredWhy", values: { why: x.code("skip", skip) } },
        );
      },
      () => {
        setSending(false);
        s.toast({ key: "upgradeImport.notAnswered" });
      },
    );
  };
  return {
    loaded,
    groups,
    setGroups,
    profiles,
    setProfiles,
    sending,
    retry: () => {
      setLoaded({ _tag: "loading" });
      setRound((n) => n + 1);
    },
    round,
    /** Nothing is ticked, so an answer is `fresh`. */
    nothing: groups.size === 0 && profiles.size === 0,
    answer: () => send({ groups: [...groups], profiles: [...profiles] }),
    fresh: () => send({ groups: [], profiles: [] }),
  };
}
export type ImportQuestion = ReturnType<typeof useImportQuestion>;
