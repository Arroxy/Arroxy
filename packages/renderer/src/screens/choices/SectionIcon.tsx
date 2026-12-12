import {
  Captions,
  FileType,
  Film,
  FolderOpen,
  Image,
  Library,
  ListChecks,
  ListVideo,
  Magnet,
  Paperclip,
  Scissors,
  ShieldBan,
  Volume2,
  type LucideIcon,
} from "lucide-react";
import { cn } from "../../lib/utils";

/**
 * The icon of each section of the choices, one per section wherever it
 * shows: a choice group in a profile, a list or a download's own choices, and
 * the same section's heading in a download's question. `both` and `part` are
 * the question's sections that no choice group is named for.
 */
const icons = {
  what: ListChecks,
  subtitles: Captions,
  where: FolderOpen,
  lists: ListVideo,
  picture: Image,
  sound: Volume2,
  both: Film,
  fileTypes: FileType,
  extras: Paperclip,
  sponsorBlock: ShieldBan,
  library: Library,
  torrents: Magnet,
  part: Scissors,
} as const satisfies Record<string, LucideIcon>;

export type SectionId = keyof typeof icons;

/** A section's icon, decorative: its heading says its name. */
export function SectionIcon({ id, className }: { id: SectionId; className?: string }) {
  const Icon = icons[id];
  return <Icon className={cn("size-4 shrink-0", className)} aria-hidden />;
}

/** Whether `id` names a section with an icon. */
export const isSection = (id: string): id is SectionId => id in icons;
