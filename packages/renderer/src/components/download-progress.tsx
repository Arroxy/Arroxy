// A download's progress as a settings row shows it: the app update's and a
// tool's setup or update.
import { Bar } from "@/components/task-bits";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";

/** A download's bar and "{done} of {total}", named `label`, while its total is known; `inline`, side by side. */
export function DownloadProgress({
  progress,
  label,
  inline = false,
}: {
  progress: { readonly done?: number; readonly total?: number } | undefined;
  label: string;
  inline?: boolean;
}) {
  const x = useText();
  if (!progress?.total) return null;
  return (
    <span className={cn("tabular-nums", inline ? "contents" : "mt-1 block max-w-64")}>
      <Bar ratio={(progress.done ?? 0) / progress.total} tone="running" label={label} />
      <span className={cn(inline && "shrink-0 tabular-nums")}>
        {x.t("settings.progress", {
          done: x.bytes(progress.done ?? 0),
          total: x.bytes(progress.total),
        })}
      </span>
    </span>
  );
}
