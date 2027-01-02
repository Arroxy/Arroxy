// One icon per verb, wherever the verb shows: an action's button, a row's
// quick button and its ⋯ menu (DESIGN.md, Shapes).  Keyed by the action's
// code; `copy_link`, `open_at_site` and `move_to_trash` are the menu's own
// verbs, which the core's task actions don't name.
import {
  AppWindow,
  Captions,
  ArrowRightLeft,
  AudioLines,
  Ban,
  Copy,
  Download,
  ExternalLink,
  File,
  FileCog,
  FileSearch,
  FileType,
  FolderInput,
  FolderOpen,
  Gauge,
  Layers,
  Link,
  ListX,
  MessageSquare,
  MessageSquareWarning,
  MicOff,
  MicVocal,
  MousePointer2,
  Pause,
  Play,
  RotateCcw,
  Scissors,
  ScrollText,
  ShieldBan,
  Square,
  Star,
  Trash2,
  Volume2,
  Zap,
  type LucideIcon,
} from "lucide-react";

export const actionIcons: Readonly<Record<string, LucideIcon>> = {
  pause: Pause,
  resume: Play,
  resume_add: Play,
  resume_downloads: Play,
  retry: RotateCcw,
  // The file on disk made anew, where Download again fetches another.
  rework: FileCog,
  try_now: Zap,
  try_with_account: Zap,
  try_without_account: Zap,
  new_link: Link,
  start_now: Zap,
  limit_speed: Gauge,
  change_folder: FolderInput,
  play_file: Play,
  open_file: File,
  open_with: AppWindow,
  show_folder: FolderOpen,
  download_again: Download,
  // Off the list, its files kept: only what takes files shows a bin.
  remove: ListX,
  drop_extra: Ban,
  copy_link: Copy,
  open_at_site: ExternalLink,
  move_to_trash: Trash2,
  send_feedback: MessageSquare,
  report_download: MessageSquareWarning,
  star_on_github: Star,
  // The actions on a downloaded file, each its choices section's icon where it has one.
  trim: Scissors,
  extract_audio: AudioLines,
  convert: ArrowRightLeft,
  loudness: Volume2,
  change_container: FileType,
  embed: Layers,
  sponsorblock: ShieldBan,
  get_lyrics: MicVocal,
  look_again: MicVocal,
  remove_lyrics: MicOff,
  // Where a file that moved is now.
  find_it: FileSearch,
  pick_result_file: MousePointer2,
  get_transcript: ScrollText,
  get_subtitles: Captions,
  stop_text: Square,
  make_text: AudioLines,
  text_from_sound: AudioLines,
  stop_making_text: Square,
};

/** The icon of the verb `code`, decorative beside its words; none for a verb without one. */
export function ActionIcon({ code, className }: { code: string; className?: string }) {
  const Icon = actionIcons[code];
  return Icon ? <Icon className={className} aria-hidden /> : null;
}
