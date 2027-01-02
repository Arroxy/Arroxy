// What is coming to Arroxy: each feature that can be voted for, with its stage
// and its preview page.  The sidebar's "Coming" menu lists those with no place
// of their own on a screen; the others stand locked in theirs (`ComingHere`). An entry's words are the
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
  MessageCircle,
  Languages,
  Phone,
  Mic,
  SpellCheck,
  FolderOpen,
  FolderSync,
  Heart,
  Import,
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
  /**
   * It stands locked in the place it will have, once the screen around that is
   * there, or is told of by the one that does, as Studio tells of splitting a
   * voice from music.  A person meets it and votes for it there, so the list
   * leaves it out.
   */
  readonly placed?: true;
}

export const COMING = [
  { id: "library", stage: "soon", icon: Library },
  { id: "torrents", stage: "soon", icon: Magnet },
  { id: "textSearch", stage: "soon", icon: Search },
  { id: "musicServices", stage: "soon", icon: ListMusic },
  { id: "browserExtension", stage: "soon", icon: Puzzle },
  { id: "makeTranscripts", stage: "soon", icon: AudioLines, placed: true },
  { id: "translateTexts", stage: "soon", icon: Languages, placed: true },
  { id: "aiSummary", stage: "soon", icon: Sparkles, placed: true },
  { id: "askVideo", stage: "soon", icon: MessageCircle, placed: true },
  { id: "openFiles", stage: "soon", icon: FolderOpen, placed: true },
  { id: "everyFormat", stage: "soon", icon: FileVideo, placed: true },
  { id: "remoteAccess", stage: "planned", icon: Smartphone },
  { id: "telegram", stage: "planned", icon: Send },
  { id: "studio", stage: "planned", icon: Clapperboard, placed: true },
  { id: "vocalSeparation", stage: "planned", icon: AudioLines, placed: true },
  { id: "subtitleEditor", stage: "planned", icon: Captions, placed: true },
  { id: "subscriptions", stage: "planned", icon: Rss },
  { id: "plugins", stage: "planned", icon: Blocks },
  { id: "selfHosting", stage: "planned", icon: Server },
  { id: "live", stage: "planned", icon: Radio },
  { id: "artists", stage: "later", icon: MicVocal, placed: true },
  { id: "favourites", stage: "later", icon: Heart, placed: true },
  { id: "fromOtherApps", stage: "later", icon: Import, placed: true },
  { id: "automations", stage: "later", icon: Workflow },
  { id: "cloudDrives", stage: "later", icon: Cloud },
  { id: "songIdentification", stage: "later", icon: Music },
  { id: "themes", stage: "later", icon: Palette },
  { id: "videoDetails", stage: "later", icon: FileText },
  { id: "editByAsking", stage: "later", icon: TextCursorInput },
  { id: "telegramChats", stage: "later", icon: MessageCircle, placed: true },
  { id: "fileHosts", stage: "later", icon: HardDriveDownload },
  { id: "usenet", stage: "later", icon: Newspaper },
  { id: "listen", stage: "soon", icon: Headphones, placed: true },
  { id: "speechModels", stage: "soon", icon: Ear, placed: true },
  { id: "severalVideos", stage: "soon", icon: ListVideo, needs: "speech" },
  { id: "speakers", stage: "later", icon: Users, placed: true },
  { id: "noteApps", stage: "soon", icon: NotebookPen, placed: true },
  { id: "documents", stage: "later", icon: FileType, placed: true },
  { id: "playlistSummary", stage: "later", icon: ListChecks, placed: true },
  { id: "dubbing", stage: "later", icon: Languages, needs: "translate" },
  { id: "recordCalls", stage: "later", icon: Phone, placed: true },
  { id: "voiceNote", stage: "later", icon: Mic, placed: true },
  { id: "watchFolder", stage: "later", icon: FolderSync, placed: true },
  { id: "typeByVoice", stage: "later", icon: Mic, placed: true },
  { id: "findMistakes", stage: "soon", icon: SpellCheck, placed: true },
  { id: "extensionInEdge", stage: "later", icon: Puzzle, placed: true },
  { id: "extensionInOpera", stage: "later", icon: Puzzle, placed: true },
] as const satisfies ReadonlyArray<Coming>;

export type ComingId = (typeof COMING)[number]["id"];
/** Those that may stand locked in a place of their own. */
export type PlacedId = Extract<(typeof COMING)[number], { readonly placed: true }>["id"];
// The one that has come in every core: the contract keeps its id, as votes for it were sent.
type Came = "scheduler";
// Every other feature the contract can vote for is on the list, and only those.
const _everyFeature: Exclude<ComingFeatureId, Came> extends ComingId ? true : never = true;
void _everyFeature;

export const comingOf = (id: string): Coming | undefined => COMING.find((c) => c.id === id);

// Those that have come in a core that turned their area on.
const broughtBy: { readonly [id: string]: Area } = {
  library: "library",
  textSearch: "search",
  musicServices: "search",
  telegram: "telegram",
};
/**
 * The entries the Coming list shows, in its order, by the areas the core turns off; one whose area isn't known yet
 * stays.  The browser extension stays until this Arroxy offers it, as a store may have it only later.
 */
export const stillComing = (
  off: ReadonlySet<string> | undefined,
  offersExtension: boolean,
): ReadonlyArray<Coming> =>
  COMING.filter((c: Coming) => {
    const area = broughtBy[c.id];
    return (
      c.placed !== true &&
      (area === undefined || off?.has(area) !== false) &&
      (c.needs === undefined || off?.has(c.needs) === false) &&
      !(c.id === "browserExtension" && offersExtension)
    );
  });
