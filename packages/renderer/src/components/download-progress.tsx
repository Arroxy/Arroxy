// A download's progress as a settings row shows it: the app update's and a
// tool's setup or update.
import { Bar } from "@/components/task-bits";
import { useText } from "@/i18n";

/** A download's bar and "{done} of {total}", named `label`, while its total is known. */
export function DownloadProgress({
  progress,
  label,
}: {
  progress: { readonly done?: number; readonly total?: number } | undefined;
  label: string;
}) {
  const x = useText();
  if (!progress?.total) return null;
  return (
    <span className="mt-1 block max-w-64 tabular-nums">
      <Bar ratio={(progress.done ?? 0) / progress.total} tone="running" label={label} />
      {x.t("settings.progress", {
        done: x.bytes(progress.done ?? 0),
        total: x.bytes(progress.total),
      })}
    </span>
  );
}
