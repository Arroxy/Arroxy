// What is coming to Arroxy: the one list behind the sidebar's "Coming" group,
// its icon rail menu and each entry's preview page. An entry's words are the
// catalog's `coming.<id>.*` (its name, what it does and two points); a stage
// says how near it is, never a date.
import {
  AudioLines,
  Blocks,
  Captions,
  Clapperboard,
  Cloud,
  FileText,
  HardDriveDownload,
  Library,
  Magnet,
  Music,
  Newspaper,
  Palette,
  Puzzle,
  Radio,
  Rss,
  Search,
  Send,
  Server,
  Smartphone,
  Sparkles,
  TextCursorInput,
  Workflow,
  Headphones,
  Ear,
  ListMusic,
  ListVideo,
  Users,
  NotebookPen,
  FileType,
  FileVideo,
  ListChecks,
  Languages,
  Phone,
  Mic,
  SpellCheck,
  FolderOpen,
  Heart,
  Import,
  MessageCircle,
  MicVocal,
  type LucideIcon,
} from "lucide-react";
import type { Area } from "@arroxy/contract/areas";
import type { ComingFeature } from "@arroxy/contract/writes";

/** How near an entry is: `soon` is one of the next releases, `planned` a later one, `later` has no date. */
export type Stage = "soon" | "planned" | "later";

export const STAGES: ReadonlyArray<Stage> = ["soon", "planned", "later"];

/** A coming feature's id, as the contract's vote names it. */
export type ComingFeatureId = (typeof ComingFeature.strict)["Type"];

export interface Coming {
  /** Also the vote's name, and the catalog's `coming.<id>`; never changes once released. */
  readonly id: ComingFeatureId;
  readonly stage: Stage;
  readonly icon: LucideIcon;
  /** The area it adds to: until a core turns that on, its words would speak of what isn't there. */
  readonly needs?: Area;
  /** The entry whose words tell of this one too, which the list shows in its place. */
  readonly partOf?: ComingFeatureId;
}

export const COMING = [
  { id: "library", stage: "soon", icon: Library },
  { id: "torrents", stage: "soon", icon: Magnet },
  { id: "textSearch", stage: "soon", icon: Search },
  { id: "musicServices", stage: "soon", icon: ListMusic },
  { id: "browserExtension", stage: "soon", icon: Puzzle },
  { id: "makeTranscripts", stage: "soon", icon: AudioLines },
  { id: "translateTexts", stage: "soon", icon: Languages },
  { id: "aiSummary", stage: "soon", icon: Sparkles },
  { id: "askVideo", stage: "soon", icon: MessageCircle },
  { id: "openFiles", stage: "soon", icon: FolderOpen },
  { id: "everyFormat", stage: "soon", icon: FileVideo },
  { id: "remoteAccess", stage: "planned", icon: Smartphone },
  { id: "telegram", stage: "planned", icon: Send },
  { id: "studio", stage: "planned", icon: Clapperboard },
  { id: "vocalSeparation", stage: "planned", icon: AudioLines, partOf: "studio" },
  { id: "subtitleEditor", stage: "planned", icon: Captions, partOf: "studio" },
  { id: "subscriptions", stage: "planned", icon: Rss },
  { id: "plugins", stage: "planned", icon: Blocks },
  { id: "selfHosting", stage: "planned", icon: Server },
  { id: "live", stage: "planned", icon: Radio },
  { id: "artists", stage: "later", icon: MicVocal },
  { id: "favourites", stage: "later", icon: Heart },
  { id: "fromOtherApps", stage: "later", icon: Import },
  { id: "automations", stage: "later", icon: Workflow },
  { id: "cloudDrives", stage: "later", icon: Cloud },
  { id: "songIdentification", stage: "later", icon: Music },
  { id: "themes", stage: "later", icon: Palette },
  { id: "videoDetails", stage: "later", icon: FileText },
  { id: "editByAsking", stage: "later", icon: TextCursorInput },
  { id: "fileHosts", stage: "later", icon: HardDriveDownload },
  { id: "usenet", stage: "later", icon: Newspaper },
  { id: "listen", stage: "soon", icon: Headphones, needs: "speech" },
  { id: "speechModels", stage: "soon", icon: Ear, needs: "speech" },
  { id: "severalVideos", stage: "soon", icon: ListVideo, needs: "speech" },
  { id: "speakers", stage: "later", icon: Users, needs: "speech" },
  { id: "noteApps", stage: "soon", icon: NotebookPen, needs: "speech" },
  { id: "documents", stage: "later", icon: FileType, needs: "speech" },
  { id: "playlistSummary", stage: "later", icon: ListChecks, needs: "ask" },
  { id: "dubbing", stage: "later", icon: Languages, needs: "translate" },
  { id: "recordCalls", stage: "later", icon: Phone, needs: "speech" },
  { id: "typeByVoice", stage: "later", icon: Mic, needs: "speech" },
  { id: "findMistakes", stage: "soon", icon: SpellCheck, needs: "speech" },
] as const satisfies ReadonlyArray<Coming>;

export type ComingId = (typeof COMING)[number]["id"];
// The one that has come in every core: the contract keeps its id, as votes for it were sent.
type Came = "scheduler";
// Every other feature the contract can vote for is on the list, and only those.
const _everyFeature: Exclude<ComingFeatureId, Came> extends ComingId ? true : never = true;
void _everyFeature;

export const comingOf = (id: string): Coming | undefined => COMING.find((c) => c.id === id);

// Those that have come in a core that turned their area on, or stand in their
// own place there: the Library and Studio on the sidebar.
const placedBy: { readonly [id: string]: string } = {
  library: "library",
  aiSummary: "ask",
  askVideo: "ask",
  makeTranscripts: "speech",
  translateTexts: "translate",
  openFiles: "opened_files",
  textSearch: "search",
  musicServices: "search",
  studio: "speech",
};
/** Whether `id` is no longer the Coming list's to show, by the areas the core turns off; unknown yet, it is. */
export const cameHere = (id: ComingId, off: ReadonlySet<string> | undefined): boolean => {
  const area = placedBy[id];
  return area !== undefined && off?.has(area) === false;
};
/** The entries the Coming list shows, in its order. */
export const stillComing = (off: ReadonlySet<string> | undefined): ReadonlyArray<Coming> =>
  COMING.filter(
    (c: Coming & { readonly id: ComingId }) =>
      c.partOf === undefined &&
      !cameHere(c.id, off) &&
      (c.needs === undefined || off?.has(c.needs) === false),
  );
