// Under the empty Downloads' first words: that a link may lead to nearly any
// file, not only a video, how to copy one of each sort, and the way to the
// page What Arroxy can do.
import { useState } from "react";
import {
  ArrowRight,
  Disc3,
  FileArchive,
  FileText,
  Image,
  type LucideIcon,
  Music,
  Package,
  Video,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { useGo } from "@/view/nav";

const sorts: ReadonlyArray<{ readonly id: string; readonly icon: LucideIcon }> = [
  { id: "video", icon: Video },
  { id: "music", icon: Music },
  { id: "pictures", icon: Image },
  { id: "app", icon: Package },
  { id: "archive", icon: FileArchive },
  { id: "disk", icon: Disc3 },
  { id: "document", icon: FileText },
];

export function AnyFile() {
  const x = useText();
  const go = useGo();
  const [on, setOn] = useState<string>();
  return (
    <div className="mt-2 flex w-full max-w-xl flex-col items-center gap-3">
      <p className="text-foreground">{x.t("queue.anyFile.lead")}</p>
      <div className="flex flex-wrap justify-center gap-1.5">
        {sorts.map(({ id, icon: Icon }) => (
          <Button
            key={id}
            size="sm"
            variant="outline"
            aria-pressed={on === id}
            className={cn(on === id && "border-primary text-primary")}
            onClick={() => setOn(on === id ? undefined : id)}
          >
            <Icon aria-hidden /> {x.t(`queue.anyFile.${id}.name`)}
          </Button>
        ))}
      </div>
      {/* Two lines high from the start, so what is under it stays as one is pressed. */}
      <p className="min-h-10 text-pretty whitespace-pre-line" role="status">
        {on === undefined
          ? x.t("queue.anyFile.press")
          : `${x.t(`queue.anyFile.${on}.how`)}\n${x.t("queue.anyFile.paste")}`}
      </p>
      <Button size="sm" variant="ghost" className="text-primary" onClick={() => go("canDo")}>
        {x.t("queue.anyFile.more")} <ArrowRight aria-hidden className="rtl:rotate-180" />
      </Button>
    </div>
  );
}
