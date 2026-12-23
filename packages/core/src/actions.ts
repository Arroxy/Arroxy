// An action on a finished download is an add whose input is a result
// (ARCHITECTURE.md, Library): its task reads no site, so the offer its plan
// resolves over is made here from what Library records of the result.
//
// Callers can rely on: `offerOfResult` makes an offer whose parts are exactly
// those given, which are the file's own (Library's `recordOf`), each carried by the format the result was made from (the one
// format of the file where Library recorded none), so the plan picks what the
// file holds and nothing else, and whatever its quality choices say.  No
// format is one a part can't be made from (`Format.noPart`): what says so of
// the site's copy says nothing of the file, which Media cuts as it is.

import type { Catalog, Format, Offer, Part, PartKind } from "@arroxy/engine/values";

/** What Library records of a result that an offer can be made from. */
export interface ResultFacts {
  readonly parts: ReadonlyArray<string>; // those its file holds
  /** The formats the result's media was made from, as its record shows them. */
  readonly formats: ReadonlyArray<Format>;
  /** The media file's own quality, as read from the file once delivered. */
  readonly arrived?: {
    readonly width?: number;
    readonly height?: number;
    readonly frameRate?: number;
    readonly hdr?: boolean;
    readonly videoCodec?: Format["videoCodec"];
    readonly audioCodec?: Format["audioCodec"];
    readonly bitrate?: number;
    readonly audioBitrate?: number;
    readonly channels?: number;
    readonly duration?: number; // seconds
  };
  /** The extension of the media file. */
  readonly container?: string;
}

const kindOfPart = (id: string): PartKind => {
  const kind = id.split(":")[0];
  return kind === "picture" ||
    kind === "sound" ||
    kind === "image" ||
    kind === "document" ||
    kind === "subtitle"
    ? kind
    : "document";
};

/** The offer a result's own record makes, for the plan of an action on it. */
export const offerOfResult = (
  r: ResultFacts,
  item: { readonly link: string; readonly catalog: Catalog },
): Offer => {
  // The media file alone: subtitle parts are files of their own, which a
  // plan must not plan to fetch (an action asks no site).
  const kept = r.parts.filter((id) => kindOfPart(id) !== "subtitle");
  const parts: ReadonlyArray<Part> = kept.map((id) => {
    const language = id.split(":")[1];
    return {
      id,
      kind: kindOfPart(id),
      ...(language === undefined || language === "und" ? {} : { language }),
    };
  });
  const a = r.arrived;
  // A format for the parts no recorded format carries: the file as it is.
  const own = r.formats
    .map(({ noPart: _site, ...f }) => ({
      ...f,
      carries: f.carries.filter((p) => kindOfPart(p) !== "subtitle"),
    }))
    .filter((f) => f.carries.length > 0);
  const carried = new Set(own.flatMap((f) => f.carries));
  const bare = kept.filter((p) => !carried.has(p));
  const formats: ReadonlyArray<Format> =
    bare.length === 0
      ? own
      : [
          ...own,
          {
            id: "file",
            carries: bare,
            ...(r.container === undefined ? {} : { container: r.container }),
            ...(a?.width === undefined ? {} : { width: a.width }),
            ...(a?.height === undefined ? {} : { height: a.height }),
            ...(a?.frameRate === undefined ? {} : { frameRate: a.frameRate }),
            ...(a?.hdr === undefined ? {} : { hdr: a.hdr }),
            ...(a?.videoCodec === undefined ? {} : { videoCodec: a.videoCodec }),
            ...(a?.audioCodec === undefined ? {} : { audioCodec: a.audioCodec }),
            ...(a?.bitrate === undefined ? {} : { bitrate: a.bitrate }),
            ...(a?.audioBitrate === undefined ? {} : { audioBitrate: a.audioBitrate }),
            ...(a?.channels === undefined ? {} : { channels: a.channels }),
          },
        ];
  return {
    link: item.link,
    catalog: item.catalog,
    parts,
    formats,
    outputs: ["media"],
    ...(a?.duration === undefined ? {} : { duration: Math.round(a.duration * 1000) }),
  };
};
