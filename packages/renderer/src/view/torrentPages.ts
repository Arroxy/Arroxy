// Which page of Settings holds which setting of torrents.

/**
 * Settings' pages about torrents, by their groups: the core's settings each
 * holds, as `torrents.<name>` but for two that are older than the rest.  A
 * group's title is `settings.torrent.group.<id>`; one alone on its page has none.
 */
export const torrentPages = {
  torrentsGeneral: [],
  torrentsSaving: [
    { id: "where", keys: ["torrents.folder"] },
    { id: "adding", keys: ["torrents.add_paused", "torrents.add_front"] },
    { id: "disk", keys: ["torrents.spare"] },
  ],
  torrentsSharing: [{ id: "only", keys: ["torrents.sharing", "torrents.add_super_seed"] }],
  torrentsCategories: [{ id: "only", keys: ["torrents.category_moves"] }],
  torrentsSpeed: [
    { id: "only", keys: ["torrents.down", "torrents.up", "torrents.count_overhead"] },
  ],
  torrentsLine: [
    { id: "only", keys: ["torrents.downloading", "slots.upload", "torrents.slow_apart"] },
  ],
  torrentsConnection: [
    {
      id: "way",
      keys: [
        "torrents.connection",
        "torrents.proxy",
        "incoming_port",
        "torrents.ask_router",
        "torrents.transport",
      ],
    },
    {
      id: "many",
      keys: [
        "torrents.connections",
        "torrents.connections_each",
        "torrents.uploads",
        "torrents.uploads_each",
      ],
    },
  ],
  torrentsFinding: [
    {
      id: "only",
      keys: ["torrents.dht", "torrents.peer_exchange", "torrents.home_network"],
    },
  ],
  torrentsPrivacy: [
    { id: "only", keys: ["torrents.encryption", "torrents.anonymous"] },
    { id: "blocked", keys: ["torrents.blocked", "torrents.block_trackers"] },
  ],
  torrentsItself: [
    { id: "computer", keys: ["torrents.awake_downloading", "torrents.awake_sharing"] },
  ],
  torrentsAdvanced: [{ id: "told", keys: ["torrents.told_address", "torrents.told_port"] }],
} as const satisfies {
  readonly [page: string]: ReadonlyArray<{
    readonly id: string;
    readonly keys: ReadonlyArray<string>;
  }>;
};
export type TorrentPage = keyof typeof torrentPages;
export const isTorrentPage = (k: string): k is TorrentPage => k in torrentPages;
/** The settings of the core those pages place; the first visit asks the last. */
export const torrentKeys: ReadonlyArray<string> = [
  ...Object.values(torrentPages).flatMap((gs) => gs.flatMap((g): ReadonlyArray<string> => g.keys)),
  "torrents.asked",
];
/** The page that holds the core's setting `key`, if it is one of theirs. */
export const torrentPageOf = (key: string): TorrentPage | undefined =>
  (Object.keys(torrentPages) as ReadonlyArray<TorrentPage>).find((p) =>
    torrentPages[p].some((g) => (g.keys as ReadonlyArray<string>).includes(key)),
  );
