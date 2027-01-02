// The icons profiles wear, by the contract's icon codes: the window and the
// browser extension draw the same ones.
import {
  Archive,
  AudioLines,
  BookOpen,
  Captions,
  Clapperboard,
  Download,
  FileText,
  Images,
  Music,
  Podcast,
  Scissors,
  SlidersHorizontal,
  type LucideIcon,
} from "lucide-react";

/** The icon codes the core accepts, in the order the icon picker lists them. */
export const iconCodes = [
  "controls",
  "download",
  "video",
  "captions",
  "audio",
  "music",
  "podcast",
  "classes",
  "clip",
  "archive",
  "images",
  "documents",
] as const;
const icons: Readonly<Record<(typeof iconCodes)[number], LucideIcon>> = {
  controls: SlidersHorizontal,
  download: Download,
  video: Clapperboard,
  captions: Captions,
  audio: AudioLines,
  music: Music,
  podcast: Podcast,
  classes: BookOpen,
  clip: Scissors,
  archive: Archive,
  images: Images,
  documents: FileText,
};
/** The icon an icon code draws; no code, or one this client lacks, draws the controls icon. */
export const iconByCode = (code: string | undefined): LucideIcon =>
  icons[code as (typeof iconCodes)[number]] ?? SlidersHorizontal;
