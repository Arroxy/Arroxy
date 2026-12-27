// A result's transcript by itself in the side pane, for a video no download
// in Downloads shows any more.
import { useEffect } from "react";
import { Pane } from "@/components/pane";
import { useText } from "@/i18n";
import { Transcript } from "@/screens/details/Transcript";
import { useResultNow } from "@/store";
import type { Moment } from "@/view/nav";

export function TranscriptPane({
  id,
  at,
  onClose,
}: {
  id: string;
  /** Each new one shows that moment. */
  at: Moment | undefined;
  onClose: () => void;
}) {
  const x = useText();
  const result = useResultNow(id);
  // Removed meanwhile, from here or another window.
  const gone = result === null || result?.state === "deleted";
  useEffect(() => {
    if (gone) onClose();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, as it goes
  }, [gone]);
  return (
    <Pane
      title={x.t("details.tab.transcript")}
      context={<span className="truncate">{result?.message}</span>}
      closeLabel={x.t("details.close")}
      onClose={onClose}
    >
      <div className="p-3">{result ? <Transcript result={result} at={at} /> : null}</div>
    </Pane>
  );
}
