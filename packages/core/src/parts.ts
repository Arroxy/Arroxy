// The modules of texts and answers (ARCHITECTURE.md, Texts and answers) and of
// what reaches the person outside Arroxy, each made once from what the daemon
// has and the parts it stands on.  A module that
// isn't built yet gives its stand-in, so what it needs from the core comes with
// `PartDeps` and no line here or in daemon.ts changes as it is built.

import { Effect, type Scope } from "effect";
import type { SqlClient } from "effect/sql";
import type { Area } from "@arroxy/contract/areas";
import { type Ai, makeAi, noAi } from "./ai.ts";
import { type Ask, makeAsk, noAsk } from "./ask/ask.ts";
import { type FilePlay, makeFilePlay, noFilePlay } from "./file-play.ts";
import type { Host } from "./host.ts";
import type { Hub } from "./hub.ts";
import type { Library } from "./library.ts";
import type { Media } from "./media.ts";
import { makeModels, type Models, noModels } from "./models.ts";
import { makeWebhook, noWebhook, type Webhook } from "./webhook.ts";
import { makeNews, type NewsDesk } from "./news.ts";
import { makeNotes, noNotes, type Notes } from "./notes.ts";
import type { OwnFolders } from "./own-folders.ts";
import type { makePlayback } from "./playback.ts";
import type { Settings } from "./settings.ts";
import type { Tasks } from "./tasks.ts";
import { type Bot, makeTelegram, noTelegram, type Telegram } from "./telegram.ts";
import { makeTextFiles, noTextFiles, type TextFiles } from "./text-files.ts";
import { makeTexts, noTexts, type Texts } from "./texts/texts.ts";

/** What the core gives every one of them. */
export interface PartDeps {
  readonly sql: SqlClient.SqlClient;
  /** Every change of a record is published here (hub.ts, `Change`). */
  readonly hub: Hub;
  readonly host: Host;
  readonly settings: Settings;
  readonly library: Library;
  readonly media: Media;
  readonly tasks: Tasks;
  readonly playback: ReturnType<typeof makePlayback>;
  /** The person's own files, in their folders or opened by themselves; absent while the area `found_files` is off. */
  readonly folders: OwnFolders | undefined;
  /** The areas that are off, with all that follows from them (contract, areas.ts). */
  readonly off: ReadonlySet<Area>;
  readonly dataFolder: string;
  /** What speaks in the person's Telegram chat; absent, no core started so has a bot. */
  readonly bot: Bot | undefined;
}

export interface Parts {
  readonly files: TextFiles;
  readonly models: Models;
  readonly ai: Ai;
  readonly texts: Texts;
  readonly ask: Ask;
  readonly notes: Notes;
  readonly play: FilePlay;
  readonly telegram: Telegram;
  readonly webhook: Webhook;
  /** The ends of downloads, for the parts that tell the person of them. */
  readonly news: Pick<NewsDesk, "ended">;
}

const noParts: Parts = {
  files: noTextFiles,
  models: noModels,
  ai: noAi,
  texts: noTexts,
  ask: noAsk,
  notes: noNotes,
  play: noFilePlay,
  telegram: noTelegram,
  webhook: noWebhook,
  news: { ended: () => Effect.void },
};

/**
 * Each lives as long as the scope, which ends as the core does.  One whose area
 * is off is its stand-in, so none of them goes on with work, gets a file or
 * looks for a program in a release that leaves it out.
 */
export const makeParts = (core: PartDeps): Effect.Effect<Parts, never, Scope.Scope> =>
  Effect.gen(function* () {
    const news = yield* makeNews(core);
    const telegram =
      core.bot === undefined || core.off.has("telegram")
        ? noTelegram
        : yield* makeTelegram({ ...core, news }, core.bot);
    const webhook = core.off.has("webhooks") ? noWebhook : yield* makeWebhook({ ...core, news });
    // All the others stand on `reading` (contract, areas.ts, `areasOff`).
    if (core.off.has("reading")) return { ...noParts, telegram, webhook, news };
    const files = yield* makeTextFiles(core);
    const makes = !core.off.has("speech");
    const models = makes ? yield* makeModels(core) : noModels;
    const ai = core.off.has("ai_sources") ? noAi : yield* makeAi(core);
    const texts = makes ? yield* makeTexts({ ...core, files, models, ai }) : noTexts;
    const ask = core.off.has("ask") ? noAsk : yield* makeAsk({ ...core, ai });
    const notes = yield* makeNotes({ ...core, files, ask });
    const play = yield* makeFilePlay({ ...core, files });
    return { files, models, ai, texts, ask, notes, play, telegram, webhook, news };
  });
