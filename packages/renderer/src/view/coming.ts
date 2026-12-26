// What is coming to Arroxy: the one list behind the sidebar's "Coming" group,
// its icon rail menu, each entry's preview page and README's "What's coming"
// section, which a test holds to this list. An entry's words are the catalog's
// `coming.<id>.*` (its name, what it does and two points); a stage says how
// near it is, never a date.
import {
  AudioLines,
  Blocks,
  Captions,
  Cloud,
  FileText,
  HardDriveDownload,
  Library,
  ListMusic,
  Magnet,
  Music,
  Newspaper,
  Palette,
  Puzzle,
  Radio,
  Rss,
  Scissors,
  Search,
  Send,
  Server,
  Smartphone,
  Sparkles,
  TextCursorInput,
  Workflow,
  type LucideIcon,
} from "lucide-react";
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
}

export const COMING = [
  { id: "library", stage: "soon", icon: Library },
  { id: "subscriptions", stage: "planned", icon: Rss },
  { id: "live", stage: "planned", icon: Radio },
  { id: "remoteAccess", stage: "planned", icon: Smartphone },
  { id: "selfHosting", stage: "planned", icon: Server },
  { id: "browserExtension", stage: "planned", icon: Puzzle },
  { id: "textSearch", stage: "planned", icon: Search },
  { id: "studio", stage: "later", icon: Scissors },
  { id: "automations", stage: "later", icon: Workflow },
  { id: "plugins", stage: "later", icon: Blocks },
  { id: "vocalSeparation", stage: "later", icon: AudioLines },
  { id: "songIdentification", stage: "later", icon: Music },
  { id: "aiSummary", stage: "later", icon: Sparkles },
  { id: "musicServices", stage: "later", icon: ListMusic },
  { id: "themes", stage: "later", icon: Palette },
  { id: "torrents", stage: "later", icon: Magnet },
  { id: "cloudDrives", stage: "later", icon: Cloud },
  { id: "subtitleEditor", stage: "later", icon: Captions },
  { id: "videoDetails", stage: "later", icon: FileText },
  { id: "editByAsking", stage: "later", icon: TextCursorInput },
  { id: "telegram", stage: "later", icon: Send },
  { id: "fileHosts", stage: "later", icon: HardDriveDownload },
  { id: "usenet", stage: "later", icon: Newspaper },
] as const satisfies ReadonlyArray<Coming>;

export type ComingId = (typeof COMING)[number]["id"];
// The ones that have come: the contract keeps their ids, as votes for them were sent.
type Came = "scheduler";
// Every other feature the contract can vote for is on the list, and only those.
const _everyFeature: Exclude<ComingFeatureId, Came> extends ComingId ? true : never = true;
void _everyFeature;

export const comingOf = (id: string): Coming | undefined => COMING.find((c) => c.id === id);

/** The entries of one stage, in the list's order. */
export const inStage = (stage: Stage): ReadonlyArray<Coming> =>
  COMING.filter((c) => c.stage === stage);
