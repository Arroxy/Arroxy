// What is coming to Arroxy: the one list behind the sidebar's "Coming" group,
// its icon rail menu, each entry's preview page and README's "What's coming"
// section, which a test holds to this list. An entry's words are the catalog's
// `coming.<id>.*` (its name, what it does and two points); a stage says how
// near it is, never a date.
import {
  AudioLines,
  Blocks,
  Library,
  Music,
  Puzzle,
  Radio,
  Rss,
  Scissors,
  Server,
  Smartphone,
  Workflow,
  type LucideIcon,
} from "lucide-react";

/** How near an entry is: `soon` is the release after this one, `planned` a later one, `later` has no date. */
export type Stage = "soon" | "planned" | "later";

export const STAGES: ReadonlyArray<Stage> = ["soon", "planned", "later"];

export interface Coming {
  /** Also the vote's name, and the catalog's `coming.<id>`; never changes once released. */
  readonly id: string;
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
  { id: "studio", stage: "later", icon: Scissors },
  { id: "automations", stage: "later", icon: Workflow },
  { id: "plugins", stage: "later", icon: Blocks },
  { id: "vocalSeparation", stage: "later", icon: AudioLines },
  { id: "songIdentification", stage: "later", icon: Music },
] as const satisfies ReadonlyArray<Coming>;

export type ComingId = (typeof COMING)[number]["id"];

export const comingOf = (id: string): Coming | undefined => COMING.find((c) => c.id === id);

/** The entries of one stage, in the list's order. */
export const inStage = (stage: Stage): ReadonlyArray<Coming> =>
  COMING.filter((c) => c.stage === stage);
