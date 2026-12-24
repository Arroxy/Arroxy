// First start's import step, for a user who came from old Arroxy: the
// core's `import` record whole, every box ticked, with Start fresh and Bring
// over in the footer.  It has neither Skip the rest nor Back: the import is
// answered once, and Start fresh is always one click away.  The answer is
// the same `edit` of the `import` record the side pane sends.
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { Retry } from "@/screens/upgrade/Retry";
import { ImportChoices } from "@/screens/upgrade/UpgradeImport";
import type { ImportQuestion } from "@/screens/upgrade/question";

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
  return <ImportChoices record={record} q={q} />;
}

/**
 * Start fresh and Bring over; with nothing ticked, Bring over is Start fresh.
 * Where old Arroxy's settings can't be read, both go on without them, as the step says.
 */
export function ImportActions({ q }: { q: ImportQuestion }) {
  const x = useText();
  const ready = q.loaded._tag === "ready" && (q.loaded.record.failed === undefined || !q.nothing);
  return (
    <>
      <Button
        variant="outline"
        disabled={q.sending || q.loaded._tag === "loading"}
        onClick={q.fresh}
      >
        {x.t("upgradeImport.fresh")}
      </Button>
      {ready ? (
        <Button disabled={q.sending} onClick={q.nothing ? q.fresh : q.answer}>
          {x.t("upgradeImport.bring")}
        </Button>
      ) : null}
    </>
  );
}
