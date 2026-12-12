// yt-dlp output written by hand, not recorded from a real run: modeled on
// what its 2026.10.26 release prints, with the fields the adapter reads and
// enough of the rest to keep the shape.  The ids, titles and links are
// invented.  A field the real yt-dlp prints differently passes here unnoticed;
// only the real-tool journeys, against the fixture site's generic links, and
// a future real-site run check the adapter against yt-dlp itself.

const versionField = {
  version: "2026.10.26",
  release_git_head: "c91f8de0bfb3577894abad716eaaa01659e6bd14",
  repository: "yt-dlp/yt-dlp",
};

const gv = (itag: string, expire: number) =>
  `https://rr3---sn-q4fl6n6s.googlevideo.com/videoplayback?expire=${expire}&ei=x1&ip=203.0.113.7&id=o-AAA&itag=${itag}&source=youtube&sig=REDACTED`;

const ytHeaders = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-us,en;q=0.5",
  "Sec-Fetch-Mode": "navigate",
};
const ytCookies =
  "VISITOR_INFO1_LIVE=AbCdEf123; Domain=.youtube.com; Path=/; Secure; Expires=1825459200; YSC=xyz; Domain=.youtube.com; Path=/; Secure";

// YouTube's timedtext URLs, which expire with the media's.
const tt = (query: string) =>
  `https://www.youtube.com/api/timedtext?v=aBcDeFgHiJk&ei=x1&opi=112496729&xoaf=5&hl=en&ip=0.0.0.0&ipbits=0&expire=1794009600&sparams=ip,ipbits,expire,v,ei,opi,xoaf&signature=REDACTED&key=yt8&${query}`;
// One subtitle track's files, trimmed to two of yt-dlp's seven types.
const track = (name: string, query: string) =>
  ["srv3", "vtt"].map((ext) => ({ ext, url: tt(`${query}&fmt=${ext}`), name }));

// Modeled on `yt-dlp -J` of a YouTube video: one with an
// English original track and a German dub, DASH streams in three codecs,
// an AI-upscaled stream, an HDR one, a DRC sound stream, an HLS stream
// (`270`, which carries no size), the muxed 360p `18` and a storyboard.  `999` stands for a DRM stream, which -J itself
// leaves out of a real dump.  Its subtitles are uploaded in English (twice:
// the plain track and one the uploader named) and German; its automatic
// captions are the English speech recognition, listed as `en-orig` and
// `en`, and machine translations, trimmed to two of the hundred-odd: of
// the recognition into German and French, and of the uploaded English into
// German (`de-en`).
export const youtubeVideo = {
  id: "aBcDeFgHiJk",
  title: "Building a Desk From One Plank",
  formats: [
    {
      format_id: "sb0",
      format_note: "storyboard",
      ext: "mhtml",
      protocol: "mhtml",
      acodec: "none",
      vcodec: "none",
      url: "https://i.ytimg.com/sb/aBcDeFgHiJk/storyboard3_L0/default.jpg",
      width: 48,
      height: 27,
      fps: 0.5,
      resolution: "48x27",
      http_headers: ytHeaders,
      format: "sb0 - 48x27 (storyboard)",
    },
    {
      format_id: "139",
      format_note: "English original, low",
      ext: "m4a",
      acodec: "mp4a.40.5",
      vcodec: "none",
      container: "m4a_dash",
      language: "en",
      language_preference: 10,
      asr: 22050,
      audio_channels: 2,
      abr: 48.776,
      tbr: 48.776,
      filesize: 3_521_337,
      url: gv("139", 1_794_009_600),
      protocol: "https",
      http_headers: ytHeaders,
      cookies: ytCookies,
    },
    {
      format_id: "140",
      format_note: "English original, medium",
      ext: "m4a",
      acodec: "mp4a.40.2",
      vcodec: "none",
      container: "m4a_dash",
      language: "en",
      language_preference: 10,
      asr: 44100,
      audio_channels: 2,
      abr: 129.478,
      tbr: 129.478,
      filesize: 3_400_000,
      filesize_approx: 3_399_100,
      url: gv("140", 1_794_002_400),
      protocol: "https",
      http_headers: ytHeaders,
      cookies: ytCookies,
    },
    {
      format_id: "251-drc",
      format_note: "English original, medium, DRC",
      ext: "webm",
      acodec: "opus",
      vcodec: "none",
      container: "webm_dash",
      language: "en",
      language_preference: 10,
      asr: 48000,
      audio_channels: 2,
      abr: 131.2,
      tbr: 131.2,
      filesize: 9_402_118,
      url: gv("251", 1_794_009_600),
      protocol: "https",
      http_headers: ytHeaders,
      cookies: ytCookies,
    },
    {
      format_id: "251",
      format_note: "English original, medium",
      ext: "webm",
      acodec: "opus",
      vcodec: "none",
      container: "webm_dash",
      language: "en",
      language_preference: 10,
      asr: 48000,
      audio_channels: 2,
      abr: 135.11,
      tbr: 135.11,
      filesize: 9_681_002,
      url: gv("251", 1_794_009_600),
      protocol: "https",
      http_headers: ytHeaders,
      cookies: ytCookies,
    },
    {
      format_id: "251-1",
      format_note: "German, medium",
      ext: "webm",
      acodec: "opus",
      vcodec: "none",
      container: "webm_dash",
      language: "de",
      language_preference: -1,
      asr: 48000,
      audio_channels: 2,
      abr: 128.4,
      tbr: 128.4,
      filesize_approx: 9_200_377.4,
      url: gv("251", 1_794_009_600),
      protocol: "https",
      http_headers: ytHeaders,
      cookies: ytCookies,
    },
    {
      format_id: "18",
      format_note: "360p",
      ext: "mp4",
      acodec: "mp4a.40.2",
      vcodec: "avc1.42001E",
      language: "en",
      language_preference: 10,
      width: 640,
      height: 360,
      fps: 25,
      asr: 44100,
      audio_channels: 2,
      tbr: 496.8,
      filesize_approx: 35_589_120,
      dynamic_range: "SDR",
      url: gv("18", 1_794_009_600),
      protocol: "https",
      http_headers: ytHeaders,
      cookies: ytCookies,
    },
    {
      format_id: "137",
      format_note: "1080p",
      ext: "mp4",
      acodec: "none",
      vcodec: "avc1.640028",
      container: "mp4_dash",
      width: 1920,
      height: 1080,
      fps: 25,
      tbr: 4402.1,
      filesize: 52_000_000,
      dynamic_range: "SDR",
      url: gv("137", 1_794_009_600),
      protocol: "https",
      http_headers: ytHeaders,
      cookies: ytCookies,
    },
    {
      format_id: "137-sr",
      format_note: "1080p, AI-upscaled",
      ext: "mp4",
      acodec: "none",
      vcodec: "avc1.640028",
      container: "mp4_dash",
      width: 1920,
      height: 1080,
      fps: 25,
      tbr: 4012.6,
      filesize: 47_399_812,
      dynamic_range: "SDR",
      url: gv("137", 1_794_009_600),
      protocol: "https",
      http_headers: ytHeaders,
      cookies: ytCookies,
    },
    {
      format_id: "399",
      format_note: "1080p",
      ext: "mp4",
      acodec: "none",
      vcodec: "av01.0.08M.08",
      container: "mp4_dash",
      width: 1920,
      height: 1080,
      fps: 25,
      tbr: 2105.4,
      filesize: 24_872_002,
      dynamic_range: "SDR",
      url: gv("399", 1_794_009_600),
      protocol: "https",
      http_headers: ytHeaders,
      cookies: ytCookies,
    },
    {
      format_id: "337",
      format_note: "2160p50 HDR",
      ext: "webm",
      acodec: "none",
      vcodec: "vp09.02.51.10.01.09.16.09.00",
      container: "webm_dash",
      width: 3840,
      height: 2160,
      fps: 50,
      tbr: 26_118.3,
      filesize: 308_621_441,
      dynamic_range: "HDR10",
      url: gv("337", 1_794_009_600),
      protocol: "https",
      http_headers: { ...ytHeaders, Cookie: "VISITOR_INFO1_LIVE=AbCdEf123" },
      cookies: ytCookies,
    },
    {
      format_id: "270",
      format_note: "1080p",
      ext: "mp4",
      acodec: "none",
      vcodec: "avc1.640028",
      width: 1920,
      height: 1080,
      fps: 25,
      tbr: 4677.4,
      dynamic_range: "SDR",
      url: "https://manifest.googlevideo.com/api/manifest/hls_playlist/expire/1794009600/ei/x1/ip/203.0.113.7/id/o-AAA/itag/270/source/youtube/sig/REDACTED/playlist/index.m3u8",
      manifest_url:
        "https://manifest.googlevideo.com/api/manifest/hls_variant/expire/1794009600/ei/x1/ip/203.0.113.7/id/o-AAA/source/youtube/sig/REDACTED/file/index.m3u8",
      protocol: "m3u8_native",
      http_headers: ytHeaders,
    },
    {
      format_id: "999",
      format_note: "1080p",
      ext: "mp4",
      acodec: "none",
      vcodec: "avc1.640028",
      width: 1920,
      height: 1080,
      has_drm: true,
      url: gv("999", 1_793_973_600),
      protocol: "https",
    },
  ],
  thumbnails: [
    { url: "https://i.ytimg.com/vi/aBcDeFgHiJk/3.jpg", preference: -37, id: "0" },
    { url: "https://i.ytimg.com/vi_webp/aBcDeFgHiJk/3.webp", preference: -36, id: "1" },
    {
      url: "https://i.ytimg.com/vi/aBcDeFgHiJk/hqdefault.jpg?sqp=-oaymwEbCKgBEF5IVfKriqkDDggBFQAAiEIYAXABwAEG&rs=AOn4CLDREDACTED",
      height: 94,
      width: 168,
      preference: -7,
      id: "2",
      resolution: "168x94",
    },
    {
      url: "https://i.ytimg.com/vi_webp/aBcDeFgHiJk/maxresdefault.webp",
      preference: -1,
      id: "3",
    },
  ],
  thumbnail: "https://i.ytimg.com/vi/aBcDeFgHiJk/maxresdefault.jpg",
  description: "One plank, no screws.",
  channel_id: "UCxxxxxxxxxxxxxxxxxxxxxx",
  channel_url: "https://www.youtube.com/channel/UCxxxxxxxxxxxxxxxxxxxxxx",
  duration: 420,
  view_count: 18_204,
  age_limit: 0,
  webpage_url: "https://www.youtube.com/watch?v=aBcDeFgHiJk",
  categories: ["Howto & Style"],
  tags: ["woodworking"],
  playable_in_embed: true,
  live_status: "not_live",
  automatic_captions: {
    "en-orig": track("English (Original)", "caps=asr&kind=asr&lang=en"),
    en: track("English", "caps=asr&kind=asr&lang=en"),
    de: track("German", "caps=asr&kind=asr&lang=en&tlang=de"),
    fr: track("French", "caps=asr&kind=asr&lang=en&tlang=fr"),
    "de-en": track("German from English", "lang=en&tlang=de"),
  },
  subtitles: {
    en: track("English", "lang=en"),
    "en-nP7-2PuUl7o": track("English - SDH", "lang=en&name=SDH"),
    de: track("German", "lang=de"),
  },
  chapters: [
    { start_time: 0, title: "Intro", end_time: 45 },
    { start_time: 45, title: "Cutting", end_time: 300.5 },
    { start_time: 300.5, title: "Finishing", end_time: 420 },
  ],
  channel: "Plank Works",
  uploader: "Plank Works",
  uploader_id: "@plankworks",
  uploader_url: "https://www.youtube.com/@plankworks",
  upload_date: "20261029",
  timestamp: 1_793_286_000,
  availability: "public",
  webpage_url_basename: "watch",
  webpage_url_domain: "youtube.com",
  extractor: "youtube",
  extractor_key: "Youtube",
  display_id: "aBcDeFgHiJk",
  fulltitle: "Building a Desk From One Plank",
  duration_string: "7:00",
  is_live: false,
  was_live: false,
  format_id: "137+140",
  ext: "mp4",
  epoch: 1_793_980_812,
  _type: "video",
  _version: versionField,
};

// `yt-dlp -J https://media.example.org/clips/launch.mp4`: the generic
// extractor's direct link, one format named by its MIME subtype, no codecs.
export const directMp4 = {
  id: "launch",
  title: "launch",
  timestamp: 1_793_534_400,
  direct: true,
  formats: [
    {
      format_id: "mp4",
      url: "https://media.example.org/clips/launch.mp4",
      ext: "mp4",
      protocol: "https",
      http_headers: { "User-Agent": "Mozilla/5.0", "Sec-Fetch-Mode": "navigate" },
      format: "mp4 - unknown",
    },
  ],
  webpage_url: "https://media.example.org/clips/launch.mp4",
  webpage_url_basename: "launch.mp4",
  webpage_url_domain: "media.example.org",
  extractor: "generic",
  extractor_key: "Generic",
  upload_date: "20261101",
  ext: "mp4",
  epoch: 1_793_980_900,
  _type: "video",
};

// `yt-dlp -J https://x.com/jo/status/11` for a post with two videos, as
// twitter.py's TwitterIE returns it: a playlist under the post's id, each
// entry under its media's `id_str`, titled with its number in a post with
// more than one.
const xVideo = (id: string, n?: number) => ({
  id,
  display_id: "11",
  title: n === undefined ? "jo - a pier" : `jo - a pier #${n}`,
  uploader: "jo",
  timestamp: 1_793_534_400,
  duration: 12.5,
  formats: [
    {
      format_id: "http-2176",
      url: `https://video.twimg.com/ext_tw_video/${id}/pu/vid/avc1/1280x720/v.mp4`,
      ext: "mp4",
      protocol: "https",
      width: 1280,
      height: 720,
      vcodec: "avc1.64001F",
      acodec: "mp4a.40.2",
      tbr: 2176,
    },
  ],
  webpage_url: "https://x.com/jo/status/11",
  extractor: "twitter",
  extractor_key: "Twitter",
  ext: "mp4",
  _type: "video",
});
export const xPostVideos = {
  _type: "playlist",
  id: "11",
  title: "jo - a pier",
  entries: [xVideo("1850000000000000001", 1), xVideo("1850000000000000002", 2)],
  webpage_url: "https://x.com/jo/status/11",
  extractor: "twitter",
  extractor_key: "Twitter",
};
// The same post with one video, which TwitterIE returns as that entry.
export const xPostVideo = xVideo("1850000000000000001");

// `yt-dlp -J --flat-playlist -I 0 https://www.youtube.com/playlist?list=PLxyz`:
// the playlist's own fields with no entry requested, as youtube/_tab.py's
// `_extract_from_playlist` returns them (its count from the playlist's
// header, `playlist_count`).
export const playlist = {
  _type: "playlist",
  id: "PLxyz",
  title: "Shop builds",
  channel: "Fixture Woodworks",
  channel_id: "UCfixturewoodAAAAAAAAAAA",
  uploader: "Fixture Woodworks",
  uploader_id: "@fixturewood",
  playlist_count: 4,
  entries: [],
  webpage_url: "https://www.youtube.com/playlist?list=PLxyz",
  original_url: "https://www.youtube.com/playlist?list=PLxyz",
  extractor: "youtube:tab",
  extractor_key: "YoutubeTab",
  _version: versionField,
};

// `yt-dlp -J https://tv.example.net/shows/42`: a broadcaster serving one
// item over four protocols.  Its API wants a bearer token, which yt-dlp
// sends with every request; its CDNs sign URLs the CloudFront way
// (`Expires`, `Signature`, `Key-Pair-Id`) and the Akamai EdgeAuth way
// (`exp=…~acl=…~hmac=…`, as Vimeo's CDN does).
const tvHeaders = {
  "User-Agent": "Mozilla/5.0",
  Authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.e30.REDACTED",
  "X-Auth-Token": "tok-REDACTED",
  Referer: "https://tv.example.net/",
};
export const broadcaster = {
  id: "42",
  title: "Episode 42",
  series: "Workshop",
  season_number: 3,
  episode_number: 42,
  formats: [
    {
      format_id: "http-480",
      url: "https://d111111abcdef8.cloudfront.net/v/42/480.mp4?Expires=1794002400&Signature=REDACTED&Key-Pair-Id=K2JCJMDEHXQW5F",
      ext: "mp4",
      protocol: "https",
      vcodec: "avc1.4d401e",
      acodec: "mp4a.40.2",
      width: 854,
      height: 480,
      http_headers: tvHeaders,
    },
    {
      format_id: "hls-1080",
      url: "https://tv-vh.akamaized.net/exp=1793973600~acl=%2Fv%2F42%2F*~hmac=REDACTED/v/42/1080/index.m3u8",
      manifest_url:
        "https://tv-vh.akamaized.net/exp=1793973600~acl=%2Fv%2F42%2F*~hmac=REDACTED/v/42/master.m3u8",
      ext: "mp4",
      protocol: "m3u8_native",
      vcodec: "avc1.640028",
      acodec: "mp4a.40.2",
      width: 1920,
      height: 1080,
      http_headers: { ...tvHeaders, "Proxy-Authorization": "Basic REDACTED" },
    },
    {
      format_id: "hls-720",
      url: "https://tv-vh.akamaized.net/exp=1793973600~acl=%2Fv%2F42%2F*~hmac=REDACTED/v/42/720/index.m3u8",
      ext: "mp4",
      protocol: "m3u8",
      vcodec: "avc1.64001f",
      acodec: "mp4a.40.2",
      width: 1280,
      height: 720,
      http_headers: tvHeaders,
    },
    {
      format_id: "rtmp-720",
      url: "rtmp://fms.tv.example.net/vod",
      play_path: "mp4:v/42/720.mp4",
      ext: "flv",
      protocol: "rtmp",
      vcodec: "avc1.64001f",
      acodec: "mp4a.40.2",
      width: 1280,
      height: 720,
    },
  ],
  http_headers: tvHeaders,
  webpage_url: "https://tv.example.net/shows/42",
  extractor: "TvExample",
  extractor_key: "TvExample",
  _type: "video",
  _version: versionField,
};

// `yt-dlp -J https://fixture-artist.bandcamp.com/track/first-light`: a
// music track, whose `track` is the track's title and `track_number` its
// place on the album.
export const bandcampTrack = {
  id: "2914735402",
  title: "Fixture Artist - First Light",
  track: "First Light",
  track_number: 3,
  artist: "Fixture Artist",
  artists: ["Fixture Artist"],
  album: "Morning Records",
  album_artist: "Fixture Artist",
  release_date: "20240315",
  uploader: "Fixture Artist",
  upload_date: "20240315",
  duration: 241.5,
  formats: [
    {
      format_id: "mp3-128",
      url: "https://t4.bcbits.com/stream/abc/mp3-128/2914735402?p=0&ts=1793980900&t=REDACTED",
      ext: "mp3",
      protocol: "https",
      vcodec: "none",
      acodec: "mp3",
      abr: 128,
      asr: 44100,
    },
  ],
  webpage_url: "https://fixture-artist.bandcamp.com/track/first-light",
  extractor: "Bandcamp",
  extractor_key: "Bandcamp",
  _type: "video",
  _version: versionField,
};

// ---- Listings: what `yt-dlp --flat-playlist --lazy-playlist -j -O
// "playlist:ARXLIST %(.{…})j"` prints, one line per row and the list's own
// fields last, modeled on YoutubeDL.py's `__process_playlist`,
// `_playlist_infodict` and `process_ie_result` (a flat row is the
// extractor's result with `add_default_extra_info` and the list's fields
// filled in where it has none, then `_fill_common_fields`), on
// youtube/_tab.py's `_extract_video`, `_extract_lockup_view_model` and
// `_extract_channel_renderer`, and on generic.py's `_extract_rss`.  Under
// `--lazy-playlist`, `n_entries` is null and `playlist_count` is what the
// extractor gave, or the number of entries of one that returns them as a
// list, as the generic extractor does for a feed (`get_full_count`).

// The list fields every row of one list carries.
const listFields = (l: {
  readonly id: string;
  readonly title: string;
  readonly url: string;
  readonly count?: number;
  readonly uploader?: string;
}) => ({
  playlist_count: l.count ?? null,
  playlist: l.title,
  playlist_id: l.id,
  playlist_title: l.title,
  playlist_uploader: l.uploader ?? null,
  playlist_uploader_id: l.uploader === undefined ? null : "@fixturewood",
  playlist_channel: l.uploader ?? null,
  playlist_channel_id: l.uploader === undefined ? null : "UCfixturewoodAAAAAAAAAAA",
  playlist_webpage_url: l.url,
  n_entries: null,
  __last_playlist_index: 0,
});

// One YouTube video row, as `_extract_video` makes it: no date (YouTube's
// listing gives only "3 weeks ago", which yt-dlp leaves out unless asked),
// a length and a view count when the listing shows them.
// yt-dlp's `formatSeconds`: `h:mm:ss`, or `m:ss` under an hour.
const durationString = (t: number) => {
  const two = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  return h > 0 ? `${h}:${two(m)}:${two(t % 60)}` : `${m}:${two(t % 60)}`;
};
// When an upcoming premiere starts: `upcomingEventData.startTime`, which
// `_extract_video` gives as `release_timestamp`, and the day
// `_fill_common_fields` makes of it.
const PREMIERE = 1_794_600_000;
const PREMIERE_DATE = new Date(PREMIERE * 1000).toISOString().slice(0, 10).replace(/-/g, "");

const ytRow = (
  list: ReturnType<typeof listFields>,
  index: number,
  v: {
    readonly id: string;
    readonly title: string;
    readonly duration?: number;
    readonly views?: number;
    readonly live?: string;
    readonly shorts?: boolean;
  },
) => {
  const url = `https://www.youtube.com/${v.shorts === true ? "shorts/" : "watch?v="}${v.id}`;
  return {
    _type: "url",
    ie_key: "Youtube",
    id: v.id,
    url,
    title: v.title,
    description: null,
    duration: v.duration ?? null,
    channel_id: "UCfixturewoodAAAAAAAAAAA",
    channel: "Fixture Woodworks",
    channel_url: "https://www.youtube.com/channel/UCfixturewoodAAAAAAAAAAA",
    uploader: "Fixture Woodworks",
    uploader_id: "@fixturewood",
    uploader_url: "https://www.youtube.com/@fixturewood",
    thumbnails: [{ url: `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`, height: 270, width: 480 }],
    timestamp: null,
    release_timestamp: v.live === "is_upcoming" ? PREMIERE : null,
    availability: null,
    // `concurrent_view_count` instead for a stream that is live or upcoming.
    ...(v.live === "is_live" || v.live === "is_upcoming"
      ? { concurrent_view_count: v.views ?? null }
      : { view_count: v.views ?? null }),
    live_status: v.live ?? null,
    // `_fill_common_fields` sets both once `live_status` is known.
    ...(v.live === undefined
      ? {}
      : { is_live: v.live === "is_live", was_live: v.live === "was_live" }),
    channel_is_verified: null,
    __x_forwarded_for_ip: null,
    webpage_url: url,
    original_url: url,
    webpage_url_basename: v.shorts === true ? v.id : "watch",
    webpage_url_domain: "youtube.com",
    extractor: "youtube",
    extractor_key: "Youtube",
    ...list,
    playlist_index: index,
    playlist_autonumber: index,
    ...(v.duration === undefined ? {} : { duration_string: durationString(v.duration) }),
    ...(v.live === "is_upcoming"
      ? { release_date: PREMIERE_DATE, release_year: Number(PREMIERE_DATE.slice(0, 4)) }
      : { release_year: null }),
    epoch: 1_794_000_000,
    _version: versionField,
  };
};

// `https://www.youtube.com/playlist?list=PLfixture`: a playlist whose page
// says it holds 4 videos: a plain one, a past live stream, a deleted video,
// which YouTube's listing keeps with no length, and an upcoming premiere.
const shelf = listFields({
  id: "PLfixture",
  title: "Shop builds",
  url: "https://www.youtube.com/playlist?list=PLfixture",
  count: 4,
  uploader: "Fixture Woodworks",
});
export const playlistRows = [
  ytRow(shelf, 1, {
    id: "aBcDeFgHiJk",
    title: "Building a Desk From One Plank",
    duration: 754,
    views: 120_431,
  }),
  ytRow(shelf, 2, {
    id: "bCdEfGhIjKl",
    title: "Sharpening, Live",
    duration: 3_605,
    views: 9_812,
    live: "was_live",
  }),
  ytRow(shelf, 3, { id: "cDeFgHiJkLm", title: "[Deleted video]" }),
  ytRow(shelf, 4, { id: "dEfGhIjKlMn", title: "Workbench Q&A", live: "is_upcoming" }),
];
// Its pictures as the playlist's own `thumbnails`, the best last, each
// given its place as its id and a resolution by YoutubeDL.py's
// `_sanitize_thumbnails`, which `process_ie_result` runs on a playlist too.
export const playlistClosing = {
  _type: "playlist",
  id: "PLfixture",
  title: "Shop builds",
  webpage_url: "https://www.youtube.com/playlist?list=PLfixture",
  playlist_count: 4,
  uploader: "Fixture Woodworks",
  channel: "Fixture Woodworks",
  channel_id: "UCfixturewoodAAAAAAAAAAA",
  extractor_key: "YoutubeTab",
  thumbnails: [
    {
      url: "https://i.ytimg.com/vi/vid00000001/hqdefault.jpg?sqp=fixture",
      height: 94,
      width: 168,
      id: "0",
      resolution: "168x94",
    },
    {
      url: "https://i.ytimg.com/vi/vid00000001/hqdefault.jpg?sqp=fixture2",
      height: 188,
      width: 336,
      id: "1",
      resolution: "336x188",
    },
  ],
};

// `https://www.youtube.com/@fixturewood/videos`: a channel's Videos tab,
// whose listing says no total; `_extract_from_tabs` names it
// "<channel> - Videos" and `_real_extract` sets its URL as given.
const videosTab = listFields({
  id: "UCfixturewoodAAAAAAAAAAA",
  title: "Fixture Woodworks - Videos",
  url: "https://www.youtube.com/@fixturewood/videos",
  uploader: "Fixture Woodworks",
});
export const tabRows = (n: number) =>
  Array.from({ length: n }, (_, i) =>
    ytRow(videosTab, i + 1, {
      id: `vid${String(i + 1).padStart(8, "0")}`,
      title: `Build ${n - i}`,
      duration: 600 + i,
      views: 1_000 - i,
    }),
  );

// `https://www.youtube.com/watch?v=aBcDeFgHiJk&list=RDaBcDeFgHiJk`: a Mix,
// which `_extract_from_playlist` lists inline with no page of its own, so
// its URL is the link given.
const mix = listFields({
  id: "RDaBcDeFgHiJk",
  title: "Mix - Building a Desk From One Plank",
  url: "https://www.youtube.com/watch?v=aBcDeFgHiJk&list=RDaBcDeFgHiJk",
});
export const mixRows = [
  ytRow(mix, 1, { id: "aBcDeFgHiJk", title: "Building a Desk From One Plank" }),
  ytRow(mix, 2, { id: "eFgHiJkLmNo", title: "Hand-cut Dovetails" }),
];

// `https://www.youtube.com/results?search_query=desk`: a video, a
// playlist (`_extract_lockup_view_model`'s `LOCKUP_CONTENT_TYPE_PLAYLIST`)
// and a channel (`_extract_channel_renderer`).
const search = listFields({
  id: "desk",
  title: "desk",
  url: "https://www.youtube.com/results?search_query=desk",
});
export const searchRows = [
  ytRow(search, 1, { id: "aBcDeFgHiJk", title: "Building a Desk From One Plank", duration: 754 }),
  {
    _type: "url",
    ie_key: "YoutubeTab",
    id: "PLfixture",
    url: "https://www.youtube.com/playlist?list=PLfixture",
    title: "Shop builds",
    thumbnails: [],
    view_count: null,
    live_status: null,
    availability: null,
    webpage_url: "https://www.youtube.com/playlist?list=PLfixture",
    original_url: "https://www.youtube.com/playlist?list=PLfixture",
    webpage_url_basename: "playlist",
    webpage_url_domain: "youtube.com",
    extractor: "youtube:tab",
    extractor_key: "YoutubeTab",
    ...search,
    playlist_index: 2,
    playlist_autonumber: 2,
    release_year: null,
    epoch: 1_794_000_000,
    _version: versionField,
  },
  {
    _type: "url",
    ie_key: "YoutubeTab",
    id: "UCfixturewoodAAAAAAAAAAA",
    url: "https://www.youtube.com/channel/UCfixturewoodAAAAAAAAAAA",
    title: "Fixture Woodworks",
    channel: "Fixture Woodworks",
    channel_id: "UCfixturewoodAAAAAAAAAAA",
    uploader: "Fixture Woodworks",
    uploader_id: "@fixturewood",
    webpage_url: "https://www.youtube.com/channel/UCfixturewoodAAAAAAAAAAA",
    original_url: "https://www.youtube.com/channel/UCfixturewoodAAAAAAAAAAA",
    webpage_url_basename: "UCfixturewoodAAAAAAAAAAA",
    webpage_url_domain: "youtube.com",
    extractor: "youtube:tab",
    extractor_key: "YoutubeTab",
    ...search,
    // The renderer's own count, which the list's fields don't replace.
    playlist_count: 212,
    playlist_index: 3,
    playlist_autonumber: 3,
    release_year: null,
    epoch: 1_794_000_000,
    _version: versionField,
  },
];

// `yt-dlp -J --flat-playlist -I 0 https://www.youtube.com/@fixturewood`:
// the channel's root with no entry requested, as `_real_extract` returns it
// when the channel has more tabs than Videos.
export const channelRoot = {
  _type: "playlist",
  id: "UCfixturewoodAAAAAAAAAAA",
  title: "Fixture Woodworks",
  channel: "Fixture Woodworks",
  channel_id: "UCfixturewoodAAAAAAAAAAA",
  uploader: "Fixture Woodworks",
  uploader_id: "@fixturewood",
  uploader_url: "https://www.youtube.com/@fixturewood",
  // Its Videos tab and two more, as `get_full_count` counts its entries.
  playlist_count: 3,
  entries: [],
  webpage_url: "https://www.youtube.com/@fixturewood",
  extractor: "youtube:tab",
  extractor_key: "YoutubeTab",
  _version: versionField,
};

// `http://media.example.org/feed.xml`: a podcast's RSS feed, newest first,
// each item a `url_transparent` result to its enclosure with its GUID
// smuggled in, its date from `pubDate` (`upload_date`, which
// `_fill_common_fields` makes from `timestamp`) and its iTunes length and
// episode; no extractor of its own, so the list's (`generic`) fills in.
const feed = listFields({
  id: "http://media.example.org/feed.xml",
  title: "Fixture Podcast",
  url: "http://media.example.org/feed.xml",
  count: 2,
});
const feedRow = (index: number, file: string, title: string, day: string, episode: number) => {
  const url = `http://media.example.org/${file}#__youtubedl_smuggle=%7B%22force_videoid%22%3A+%22fixture-${file}%22%7D`;
  return {
    _type: "url_transparent",
    url,
    title,
    description: null,
    timestamp: Date.parse(`${day}T12:00:00Z`) / 1000,
    duration: 1_800,
    thumbnail: null,
    episode: null,
    episode_number: episode,
    season_number: null,
    age_limit: null,
    webpage_url: url,
    original_url: url,
    webpage_url_basename: file,
    webpage_url_domain: "media.example.org",
    extractor: "generic",
    extractor_key: "Generic",
    ...feed,
    playlist_index: index,
    playlist_autonumber: index,
    duration_string: "30:00",
    upload_date: day.replace(/-/g, ""),
    release_year: null,
    epoch: 1_794_000_000,
    _version: versionField,
  };
};
export const feedRows = [
  feedRow(1, "ep2.m4a", "Episode 2", "2026-11-01", 2),
  feedRow(2, "ep1.m4a", "Episode 1", "2026-10-25", 1),
];

// `https://www.youtube.com/@fixturetopic`: a Topic channel (YouTube's own
// channel for an artist's music), which has no Videos tab: yt-dlp fails
// `<link>/videos` as `This channel does not have a videos tab`, and lists
// the channel's uploads playlist (`UU` and the channel id's rest) only for
// its root (youtube/_tab.py's `_real_extract`).  Its own page, with no
// entry requested (`-J --flat-playlist -I 0`), names it by the id the link
// gave (`_empty_playlist`).  Hand-written, as every listing here, until a
// capture run replaces it (capture.ts).
export const topicRoot = {
  _type: "playlist",
  id: "@fixturetopic",
  title: "Fixture Artist - Topic",
  channel: "Fixture Artist - Topic",
  channel_id: "UCfixturetopicAAAAAAAAAA",
  uploader: "Fixture Artist - Topic",
  uploader_id: "@fixturetopic",
  playlist_count: 0,
  entries: [],
  webpage_url: "https://www.youtube.com/@fixturetopic",
  extractor: "youtube:tab",
  extractor_key: "YoutubeTab",
  _version: versionField,
};
const topicUploads = {
  ...listFields({
    id: "UUfixturetopicAAAAAAAAAA",
    title: "Uploads from Fixture Artist - Topic",
    url: "https://www.youtube.com/playlist?list=UUfixturetopicAAAAAAAAAA",
    uploader: "Fixture Artist - Topic",
  }),
  playlist_channel_id: "UCfixturetopicAAAAAAAAAA",
};
export const topicUploadsRows = [
  ytRow(topicUploads, 1, { id: "topicAAAAAA", title: "First Light", duration: 214 }),
  ytRow(topicUploads, 2, { id: "topicBBBBBB", title: "Low Tide", duration: 187 }),
];

// `https://blog.example.org/builds`: a web page embedding two YouTube
// videos, which the generic extractor lists as `url` results of the
// YouTube extractor (`ie_key`), apart from a feed's items, which have none.
const page = {
  ...listFields({
    id: "builds",
    title: "Builds",
    url: "https://blog.example.org/builds",
  }),
};
export const embedsRows = [1, 2].map((i) => ({
  _type: "url",
  ie_key: "Youtube",
  url: `https://www.youtube.com/watch?v=embed${String(i).padStart(6, "0")}`,
  webpage_url: `https://www.youtube.com/watch?v=embed${String(i).padStart(6, "0")}`,
  extractor: "generic",
  extractor_key: "Generic",
  ...page,
  playlist_index: i,
  playlist_autonumber: i,
  epoch: 1_794_000_000,
  _version: versionField,
}));

// `https://fixture-artist.bandcamp.com/music`: an artist's albums and the
// tracks it holds outside any album, each a bare `url` result: bandcamp.py's
// `BandcampUserIE` builds them with `playlist_from_matches`, naming no
// extractor and no id, so each row carries its list's extractor.
const discography = listFields({
  id: "fixture-artist",
  title: "Fixture Artist",
  url: "https://fixture-artist.bandcamp.com/music",
});
export const discographyRows = [
  "https://fixture-artist.bandcamp.com/album/tides",
  "https://fixture-artist.bandcamp.com/track/first-light",
  "https://fixture-artist.bandcamp.com/track/low-water",
].map((url, i) => ({
  _type: "url",
  url,
  webpage_url: url,
  extractor: "Bandcamp:user",
  extractor_key: "BandcampUser",
  ...discography,
  playlist_index: i + 1,
  playlist_autonumber: i + 1,
  epoch: 1_794_000_000,
  _version: versionField,
}));
// `yt-dlp -j` over the artist page's two bare tracks, as the listing
// resolves them: each track's whole info, `original_url` the link asked.
export const discographySingles = [
  ["first-light", "2914735402"],
  ["low-water", "2914735403"],
].map(([slug, id]) => ({
  ...bandcampTrack,
  id,
  title: `Fixture Artist - ${slug}`,
  webpage_url: `https://fixture-artist.bandcamp.com/track/${slug}`,
  original_url: `https://fixture-artist.bandcamp.com/track/${slug}`,
}));

// `https://soundcloud.com/fixture-band/sets/tides`: a set's tracks, each a
// `url_transparent` result for SoundCloud's track extractor by the track's
// permalink and numeric id (soundcloud.py's `_extract_set`), the set's id
// its own numeric one.  A row that names its extractor carries it as
// `extractor_key` too (YoutubeDL's `add_default_extra_info` sets it first).
const soundcloudSet = listFields({
  id: "2284613",
  title: "Tides",
  url: "https://soundcloud.com/fixture-band/sets/tides",
});
export const soundcloudSetRows = [
  ["first-light", "1812978515"],
  ["low-water", "1812978516"],
].map(([slug, id], i) => ({
  _type: "url_transparent",
  ie_key: "Soundcloud",
  id,
  url: `https://soundcloud.com/fixture-band/${slug}`,
  extractor: "soundcloud",
  extractor_key: "Soundcloud",
  ...soundcloudSet,
  playlist_index: i + 1,
  playlist_autonumber: i + 1,
  epoch: 1_794_000_000,
  _version: versionField,
}));
