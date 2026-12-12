// First start's import step, for a user who came from old Arroxy: the
// core's `import` record whole, every box ticked, with Start fresh and Bring
// over in the footer.  It has neither Skip the rest nor Back: the import is
// answered once, and Start fresh is always one click away.  The answer is
// the same `edit` of the `import` record the side pane sends.
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { type ImportRead, useStore } from "@/store";
import { Retry } from "@/screens/upgrade/Retry";
import { type Group, ImportChoices } from "@/screens/upgrade/UpgradeImport";

type Loaded =
  | { readonly _tag: "loading" }
  | { readonly _tag: "gone" }
  | { readonly _tag: "failed" }
  | { readonly _tag: "ready"; readonly record: ImportRead };

/** The import's question and what is ticked, read while `active`. */
export function useImportQuestion(active: boolean) {
  const s = useStore();
  const x = useText();
  const [loaded, setLoaded] = useState<Loaded>({ _tag: "loading" });
  const [groups, setGroups] = useState<ReadonlySet<Group>>(new Set());
  const [profiles, setProfiles] = useState<ReadonlySet<string>>(new Set());
  const [sending, setSending] = useState(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!active) return;
    let live = true;
    s.importQuestion().then(
      (record) => {
        if (!live) return;
        if (record === undefined) return setLoaded({ _tag: "gone" });
        setLoaded({ _tag: "ready", record });
        setGroups(new Set(record.groups.map((g) => g.group)));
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
  const answer = (ticked: { groups: ReadonlyArray<Group>; profiles: ReadonlyArray<string> }) => {
    setSending(true);
    const patch = ticked as { groups: ReadonlyArray<never>; profiles: ReadonlyArray<string> };
    s.edit([{ ref: { _tag: "import" }, patch }]).then(
      (r) => {
        setSending(false);
        const result = r.results[0];
        if (result?.outcome === "changed") return;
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
    answer,
  };
}
export type ImportQuestion = ReturnType<typeof useImportQuestion>;

export function ImportStep({ q }: { q: ImportQuestion }) {
  const x = useText();
  const { loaded } = q;
  if (loaded._tag === "loading")
    return (
      <div role="status" className="flex items-center justify-center gap-2 text-sm">
        <Spinner aria-hidden />
        {x.t("upgradeImport.loading")}
      </div>
    );
  if (loaded._tag !== "ready")
    return (
      <div className="flex flex-col items-center gap-2">
        <p role="status" className="text-sm text-muted-foreground">
          {x.t(loaded._tag === "gone" ? "upgradeImport.answered" : "upgradeImport.noCore")}
        </p>
        {loaded._tag === "failed" ? (
          <Retry label={x.t("upgradeImport.retry")} again={q.round > 0} onRetry={q.retry} />
        ) : null}
      </div>
    );
  const { record } = loaded;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">{x.t("firstStart.importLead")}</p>
      <ImportChoices
        cards
        record={record}
        groups={q.groups}
        profiles={q.profiles}
        setGroups={q.setGroups}
        setProfiles={q.setProfiles}
        sending={q.sending}
      />
    </div>
  );
}

/** Start fresh and Bring over; with nothing ticked, Bring over is Start fresh. */
export function ImportActions({ q }: { q: ImportQuestion }) {
  const x = useText();
  const nothing = q.groups.size === 0 && q.profiles.size === 0;
  const fresh = () => q.answer({ groups: [], profiles: [] });
  const ready = q.loaded._tag === "ready" && q.loaded.record.failed === undefined;
  return (
    <>
      <Button variant="outline" disabled={q.sending || q.loaded._tag === "loading"} onClick={fresh}>
        {x.t("upgradeImport.fresh")}
      </Button>
      {ready ? (
        <Button
          disabled={q.sending}
          onClick={() =>
            nothing ? fresh() : q.answer({ groups: [...q.groups], profiles: [...q.profiles] })
          }
        >
          {x.t("upgradeImport.bring")}
        </Button>
      ) : null}
    </>
  );
}
