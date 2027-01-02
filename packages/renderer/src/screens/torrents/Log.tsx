// What a torrent did, and when: the newest first, down to when it was added.
import { useText } from "@/i18n";
import type { Torrent } from "@/store";

export function Log({ whole }: { whole: Torrent }) {
  const x = useText();
  const lines = [
    ...(whole.log ?? []).map(({ at, state, need }) => ({
      at,
      words:
        need === undefined
          ? x.t(`code.value.TorrentState.${state}`)
          : x.t(`code.value.TorrentNeed.${need}`),
    })),
    { at: whole.added, words: x.t("torrents.logAdded") },
  ];
  return (
    <ol aria-label={x.t("torrents.pane.log")} className="text-sm">
      {lines.map(({ at, words }, i) => (
        // Two lines may be of one moment, and new ones come on top.
        <li
          key={`${lines.length - i} ${at}`}
          className="flex flex-wrap gap-x-4 border-b py-1.5 last:border-0"
        >
          <time dateTime={at} className="w-40 shrink-0 text-muted-foreground tabular-nums">
            {x.dayTime(at)}
          </time>
          <span className="min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]">{words}</span>
        </li>
      ))}
    </ol>
  );
}
