// The values of torrents: how all of them run, as a person sets it once.  What one of them does otherwise is its own record's.

import { Schema } from "effect";
import { ByteRate, Bytes, Count, Path, Port } from "./base.ts";
import { arr, enumOf, oneOf, opt, OwnText, phrasesOf, SiteText, struct, vtagged } from "./codec.ts";
import { takesNote } from "./takes.ts";

/**
 * The network connection torrents use.  With `one_connection` nothing of them goes
 * by another: while it isn't there, they wait.
 */
export const TorrentConnection = oneOf([
  vtagged("any_connection", {}),
  // By the system's name for it, such as `utun4` or `Ethernet 2`.
  vtagged("one_connection", {
    name: OwnText.check(
      Schema.isPattern(/^[^,\p{Cc}]*[^,\s\p{Cc}][^,\p{Cc}]*$/u, takesNote("connection_name")),
    ),
  }),
]);
export const TorrentProxy = enumOf("TorrentProxy", {
  arroxys: "Arroxy's own route, so its proxy where it has one",
  none: "No proxy, whatever Arroxy's route is",
});
export const TorrentTransport = enumOf("TorrentTransport", {
  both: "TCP and µTP",
  tcp: "TCP only",
  utp: "µTP only",
});
export const TorrentEncryption = enumOf("TorrentEncryption", {
  preferred: "When the peer can",
  required: "Always, which leaves out peers without it",
  disabled: "Never",
});
/** What happens once a torrent is downloaded.  `share_back` ends at whichever comes first. */
export const TorrentSharing = oneOf([
  vtagged("share_back", {
    // Of what was downloaded.
    ratio: opt(Schema.Finite.check(Schema.isGreaterThan(0, takesNote("number_above_zero")))),
    hours: opt(Schema.Finite.check(Schema.isGreaterThan(0, takesNote("number_above_zero")))),
  }),
  vtagged("share_ever", {}),
  vtagged("share_none", {}),
]);

const four = String.raw`(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)`;
const six = String.raw`(?=[\da-f:]*:[\da-f:]*:)[\da-f:]{2,39}`;
const addresses = new RegExp(
  `^(?:${four}(?:/(?:3[0-2]|[12]?\\d)|-${four})?|${six}(?:/(?:12[0-8]|1[01]\\d|[1-9]?\\d)|-${six})?)$`,
  "i",
);

/** The settings of torrents (values.ts, `settingFields`), beside `incoming_port` and `slots.upload`. */
export const torrentSettings = {
  // Until they have, each of their settings holds as it ships, and no torrent waits for it.
  "torrents.asked": Schema.Boolean,
  "torrents.folder": Path,
  // Where its category has a folder; unset, they stay, as somebody may have put them there.
  "torrents.category_moves": Schema.Boolean,
  // What a torrent's own rule may say otherwise.
  "torrents.sharing": TorrentSharing,
  // Of one that is added, where the window that asks says nothing else.
  "torrents.add_paused": Schema.Boolean,
  "torrents.add_front": Schema.Boolean,
  "torrents.add_super_seed": Schema.Boolean,
  "torrents.downloading": Count,
  // One that hardly moves lets the next one start, too.
  "torrents.slow_apart": Schema.Boolean,
  // Of torrents alone; `speed_limit` holds for them and the other downloads together.
  "torrents.down": ByteRate,
  "torrents.up": ByteRate,
  "torrents.count_overhead": Schema.Boolean,
  "torrents.spare": Bytes,
  "torrents.connection": TorrentConnection,
  "torrents.proxy": TorrentProxy,
  "torrents.ask_router": Schema.Boolean,
  "torrents.transport": TorrentTransport,
  "torrents.connections": Count,
  "torrents.uploads": Count,
  "torrents.connections_each": Count,
  "torrents.uploads_each": Count,
  // Private torrents use neither, whatever these say.
  "torrents.dht": Schema.Boolean,
  "torrents.peer_exchange": Schema.Boolean,
  // It tells everybody on the home network what is downloaded, and lets a tracker
  // a stranger named lead there.
  "torrents.home_network": Schema.Boolean,
  "torrents.encryption": TorrentEncryption,
  "torrents.anonymous": Schema.Boolean,
  "torrents.blocked": arr(
    OwnText.check(Schema.isPattern(addresses, takesNote("network_addresses"))),
  ),
  "torrents.block_trackers": Schema.Boolean,
  "torrents.told_address": OwnText.check(
    Schema.isPattern(new RegExp(`^(?:${four}|${six})$`, "i"), takesNote("network_address")),
  ),
  "torrents.told_port": Port,
  "torrents.awake_downloading": Schema.Boolean,
  "torrents.awake_sharing": Schema.Boolean,
} as const;
export const torrentSettingMessages = {
  "torrents.asked": "The person has said how torrents should work",
  "torrents.folder": "Where torrents are saved",
  "torrents.add_paused": "A torrent that is added waits paused",
  "torrents.add_front": "A torrent that is added goes to the front of the line",
  "torrents.add_super_seed": "A torrent that is added gives each peer other pieces",
  "torrents.category_moves": "The files of a torrent that gets another category move to its folder",
  "torrents.sharing": "What happens once a torrent is downloaded",
  "torrents.downloading": "How many torrents download at once",
  "torrents.slow_apart": "Torrents that hardly move don't count among those that run at once",
  "torrents.down": "How fast all torrents together download, in bytes per second",
  "torrents.up": "How fast all torrents together upload, in bytes per second",
  "torrents.count_overhead": "The speed limits of torrents hold for what the protocol itself takes",
  "torrents.spare": "Torrents stop while a drive has less free than this, in bytes",
  "torrents.connection":
    "The network connection torrents use; with one picked, they wait while it isn't there",
  "torrents.proxy": "Which proxy torrents use",
  "torrents.ask_router": "Ask the router to let peers reach this computer",
  "torrents.transport": "What torrents are sent over",
  "torrents.connections": "How many peers all torrents together are connected to",
  "torrents.uploads": "How many peers all torrents together send to at once",
  "torrents.connections_each":
    "How many peers one torrent is connected to, where it has no number of its own",
  "torrents.uploads_each":
    "How many peers one torrent sends to at once, where it has no number of its own",
  "torrents.dht": "Find peers without a tracker (DHT)",
  "torrents.peer_exchange": "Peers tell each other who else is there",
  "torrents.home_network": "Look for peers on the home network",
  "torrents.encryption": "When connections to peers are encrypted",
  "torrents.anonymous": "Don't tell peers and trackers which app this is",
  "torrents.blocked": "Addresses no part of a torrent is exchanged with",
  "torrents.block_trackers": "The blocked addresses hold for trackers too",
  "torrents.told_address": "The address trackers are told, in place of the one they see",
  "torrents.told_port": "The port trackers are told, in place of the real one",
  "torrents.awake_downloading": "The computer stays awake while torrents download",
  "torrents.awake_sharing": "The computer stays awake while torrents are shared",
} as const satisfies { readonly [K in keyof typeof torrentSettings]: string };

// ---- One torrent.

export const TorrentId = OwnText.pipe(Schema.brand("TorrentId"));
export const TorrentCategoryId = OwnText.pipe(Schema.brand("TorrentCategoryId"));
/** A category's name, or a tag, as it is told from others: upper and lower case are one. */
export const wordKey = (text: string): string => tidy(text).normalize("NFC").toLowerCase();
/** A name or a tag as it is kept: a space is one space. */
export const tidy = (text: string): string => text.replace(/\s+/gu, " ").trim();
/**
 * What goes on with a torrent.  One that is `retrying` or `needs_you` says why in
 * its `needs`.
 */
export const TorrentState = enumOf("TorrentState", {
  finding: "Its files are asked for of others",
  choosing: "Waits for the person to pick its files",
  waiting: "Waits its turn",
  downloading: "Downloads, and is shared meanwhile",
  checking: "Its files are read through",
  moving: "Its files are moved",
  sharing: "Downloaded, and shared",
  ended: "Downloaded, and its sharing has ended",
  paused: "Paused",
  retrying: "Can't go on now, and is tried again by itself",
  needs_you: "Can't go on without the person",
  removing: "Being removed",
});
/** Why one can't go on. */
export const TorrentNeed = enumOf("TorrentNeed", {
  full: "Its drive has no room for it",
  offline: "Its drive isn't connected",
  folder: "Its folder can't be used",
  another: "Another file has the place of one of its own",
  too_long: "No name for it fits its folder",
  inside: "That folder is the torrent's own",
  gone: "Files of it that were finished aren't there",
  changed: "Files of it were changed after it was finished",
  no_trash: "The trash takes none of its files",
  not_allowed: "A file of it may not be written or read",
  drive: "Its drive couldn't be written or read",
  refused: "It can't be downloaded: the torrent program doesn't take it",
  way: "There is no way out for it, as the person set it",
  tool: "The torrent program isn't ready",
  program: "The torrent program ended by itself",
  terms: "The person hasn't read yet what Arroxy is for",
});
export const TorrentPriority = enumOf("TorrentPriority", {
  off: "Not downloaded",
  normal: "Normal",
  high: "Before the normal ones",
  top: "First",
});
export const TorrentEnded = enumOf("TorrentEnded", {
  ratio: "It reached its ratio",
  hours: "It was shared for as long as it should be",
  rule: "It isn't to be shared",
  person: "The person stopped it",
});
// An address a stranger named, which may hold a key of the person's own.
export const TorrentTracker = struct({ url: SiteText, tier: Schema.Int });
/** Why what was given is no torrent Arroxy takes. */
export const NoTorrent = phrasesOf("NoTorrent", {
  not_a_torrent: "it is no magnet link and no torrent file",
  not_fetched: "no torrent file came from that address",
  terms: "what Arroxy is for is to be read first",
  too_big: "it is larger than any torrent file should be",
  too_long: "no name for it fits that folder",
  none_picked: "none of its files is picked",
  no_category: "there is no such category",
  shared_folder: "another torrent's files are in its folder, so it can't be renamed on the drive",
  barred:
    "nothing is saved in that folder: the computer starts programs from it, or it is Arroxy's own",
});
