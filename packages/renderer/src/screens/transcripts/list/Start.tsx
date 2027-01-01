// What to start with on Transcripts: what the Library has with a transcript,
// opening a file of one's own, and, still to come, recording a call or a note and
// watching a folder.
import type { LucideIcon } from "lucide-react";
import { FolderOpen, FolderSync, Library, Mic, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { ComingHere, Later } from "@/screens/coming/ComingHere";

const tile =
  "flex w-full flex-col items-start justify-start gap-3 rounded-xl border border-border bg-card p-4 text-start whitespace-normal";

export function Start({
  across,
  library,
  pick,
  opening,
}: {
  across: number;
  /** Shows what the Library has with a transcript, `count` of them; with none, all it has. */
  library: { readonly count: number | undefined; readonly show: () => void } | undefined;
  /** Asks for files to open; none where this core opens none, which stands locked where a later one will. */
  pick: (() => void) | undefined;
  /** How many files are being opened. */
  opening: number;
}) {
  const x = useText();
  const looks = (Icon: LucideIcon, name: string, hint: string | undefined) => (
    <>
      <Icon aria-hidden className="size-6 stroke-[1.5] text-primary" />
      <span>
        <span className="block text-sm font-semibold">{name}</span>
        <span className="block min-h-4 text-xs font-normal text-muted-foreground">{hint}</span>
      </span>
    </>
  );
  const look = (Icon: LucideIcon, key: "openFiles" | "record" | "memo" | "watch") =>
    looks(Icon, x.t(`transcripts.start.${key}.name`), x.t(`transcripts.start.${key}.hint`));
  const live = cn(tile, "hover:border-primary/60 hover:bg-primary/5");
  return (
    <div className="flex flex-col gap-2">
      <div
        className="grid gap-3"
        style={{ gridTemplateColumns: `repeat(${across}, minmax(0, 1fr))` }}
      >
        {library === undefined ? null : (
          <Button variant="ghost" size="block" className={live} onClick={library.show}>
            {looks(
              Library,
              x.t("transcripts.start.library.name"),
              library.count === undefined
                ? undefined
                : library.count === 0
                  ? x.t("transcripts.start.library.none")
                  : x.t("transcripts.start.library.hint", { count: library.count }),
            )}
          </Button>
        )}
        {pick === undefined ? (
          <Later area="opened_files" id="openFiles" className="flex">
            <span className={tile}>{look(FolderOpen, "openFiles")}</span>
          </Later>
        ) : (
          <Button variant="ghost" size="block" className={live} onClick={pick}>
            {look(FolderOpen, "openFiles")}
          </Button>
        )}
        <ComingHere id="recordCalls" className="flex">
          <span className={tile}>{look(Phone, "record")}</span>
        </ComingHere>
        <ComingHere own="voiceNote" className="flex">
          <span className={tile}>{look(Mic, "memo")}</span>
        </ComingHere>
        <ComingHere own="watchFolder" className="flex">
          <span className={tile}>{look(FolderSync, "watch")}</span>
        </ComingHere>
      </div>
      <p role="status" className="flex items-center gap-2 px-1 text-sm empty:hidden">
        {opening > 0 ? (
          <>
            <Spinner aria-hidden />
            {x.t("transcripts.opening", { count: opening })}
          </>
        ) : null}
      </p>
    </div>
  );
}
