// What sites really answered people, as yt-dlp and gallery-dl told it, and what
// must follow.  `source` says where a row's words come from: a recording, a
// public report whose line they are modeled on, or, where it says hand-written,
// the tool's own code.  Links and ids are made up.  `follows` is what
// ARCHITECTURE.md promises for them (Waits, Failures), never what the core was
// seen to do.

import * as fs from "node:fs";

/** When a row's site is first asked, in microseconds. */
export const START = Date.UTC(2026, 11, 31) * 1000;

/** One run of a tool, as it ended: what it printed, and with which exit code. */
export interface Said {
  readonly by: "yt-dlp" | "gallery-dl";
  readonly stderr?: ReadonlyArray<string>;
  readonly stdout?: ReadonlyArray<string>;
  readonly exit: number;
  /** What yt-dlp prints of the item in the error's place, to a run told to go on where it finds no formats. */
  readonly item?: object;
}

export interface BadAnswer {
  /** What the person met. */
  readonly name: string;
  readonly source: string;
  readonly link: string;
  /** Another link at that site, whose own turn shows whether the site is held. */
  readonly other: string;
  /** Signed in at the site from the start, as the site its sign-in is known by. */
  readonly account?: string;
  /** What each downloader says of the link, whenever it is asked. */
  readonly said: ReadonlyArray<Said>;
  /** What the download itself ends with, where the look-up went well. */
  readonly fetched?: Said;
  /** The site answers no request at all, the core's own check of it included. */
  readonly silent?: true;
  readonly follows: {
    /** The code of the failure or the wait the download shows, and why where the wait says. */
    readonly sees: string;
    /**
     * Minutes until Arroxy asks again by itself, for the link or its file, by any
     * downloader and as anyone, or, where the others wait too, for one of them;
     * `soon`, within a minute, then ever more seldom.
     */
    readonly again: number | "soon" | "never";
    /** Whether the site's other downloads go on until then. */
    readonly others: "go on" | "wait";
  };
}

/** A failed run of yt-dlp's, by its last words. */
const ytdlp = (...stderr: ReadonlyArray<string>): Said => ({ by: "yt-dlp", stderr, exit: 1 });
/** A run of gallery-dl's that ended in an error, which it prints as its last message. */
const galleryDl = (error: string, message: string, ...stderr: ReadonlyArray<string>): Said => ({
  by: "gallery-dl",
  stdout: [JSON.stringify([-1, { error, message }])],
  stderr,
  exit: 0,
});
const captured = (file: string): Said => {
  const { stdout, stderr, exit } = JSON.parse(
    fs.readFileSync(new URL(`../../engine-ytdlp/test/captured/${file}`, import.meta.url), "utf8"),
  ) as { stdout: ReadonlyArray<string>; stderr: ReadonlyArray<string>; exit: number };
  return { by: "yt-dlp", stdout, stderr, exit };
};

const REPORT =
  "; please report this issue on  https://github.com/yt-dlp/yt-dlp/issues?q= , filling out the appropriate issue template. Confirm you are on the latest version using  yt-dlp -U";
const COOKIES =
  " Use --cookies-from-browser or --cookies for the authentication. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp  for how to manually pass cookies";

const youtube = {
  link: "https://www.youtube.com/watch?v=aBcDeFgHiJk",
  other: "https://www.youtube.com/watch?v=bBcDeFgHiJk",
};

export const badAnswers: ReadonlyArray<BadAnswer> = [
  {
    name: "a private YouTube video",
    source: "captured: packages/engine-ytdlp/test/captured/private-video.json",
    ...youtube,
    said: [captured("private-video.json")],
    follows: { sees: "sign_in/private", again: "never", others: "go on" },
  },
  {
    name: "YouTube asks whether Arroxy is a bot",
    source: "yt-dlp issue 10128",
    ...youtube,
    said: [ytdlp(`ERROR: [youtube] aBcDeFgHiJk: Sign in to confirm you’re not a bot.${COOKIES}`)],
    follows: { sees: "turned_away", again: 30, others: "wait" },
  },
  {
    name: "YouTube asks to slow down for an hour",
    source: "yt-dlp issue 14921",
    ...youtube,
    said: [
      ytdlp(
        "ERROR: [youtube] aBcDeFgHiJk: Video unavailable. This content isn't available, try again later. The current session has been rate-limited by YouTube for up to an hour. It is recommended to use `-t sleep` to add a delay between video requests to avoid exceeding the rate limit. For more information, refer to  https://github.com/yt-dlp/yt-dlp/wiki/Extractors#this-content-isnt-available-try-again-later",
      ),
    ],
    follows: { sees: "cooldown", again: 60, others: "wait" },
  },
  {
    name: "a YouTube premiere hours away",
    source: "hand-written from yt-dlp's code (youtube/_video.py), which passes on YouTube's words",
    ...youtube,
    said: [
      {
        ...ytdlp("ERROR: [youtube] aBcDeFgHiJk: Premieres in 3 hours"),
        item: {
          id: "aBcDeFgHiJk",
          title: "A walk",
          extractor: "youtube",
          extractor_key: "Youtube",
          webpage_url: "https://www.youtube.com/watch?v=aBcDeFgHiJk",
          formats: [],
          live_status: "is_upcoming",
          release_timestamp: START / 1_000_000 + 3 * 3600,
        },
      },
    ],
    follows: { sees: "not_yet", again: 180, others: "go on" },
  },
  {
    name: "a file its site no longer has, answered as a refusal",
    source:
      "hand-written: yt-dlp's words for the 403 that many file hosts answer for a file they don't have",
    link: "https://files.example.org/clips/gone.mp4",
    other: "https://files.example.org/clips/there.mp4",
    said: [
      ytdlp(
        "[generic] Extracting URL: https://files.example.org/clips/gone.mp4",
        "ERROR: [generic] Unable to download webpage: HTTP Error 403: Forbidden (caused by <HTTPError 403: Forbidden>)",
      ),
    ],
    follows: { sees: "sign_in/link_refused", again: "never", others: "go on" },
  },
  {
    name: "a site that refuses the whole network",
    source: "yt-dlp issue 15089",
    link: "https://rumble.com/v1abcd-a-walk.html",
    other: "https://rumble.com/v2abcd-a-swim.html",
    said: [
      ytdlp(
        "[Rumble] Extracting URL: https://rumble.com/v1abcd-a-walk.html",
        "ERROR: [Rumble] v1abcd-a-walk.html: Unable to download webpage: HTTP Error 403: Forbidden (caused by <HTTPError 403: Forbidden>)",
      ),
    ],
    follows: { sees: "blocked", again: 15, others: "wait" },
  },
  {
    name: "a SoundCloud track that isn't there",
    source: "yt-dlp issue 16603",
    link: "https://soundcloud.com/arroxy-example/a-walk",
    other: "https://soundcloud.com/arroxy-example/a-swim",
    said: [
      ytdlp(
        "ERROR: [soundcloud] arroxy-example/a-walk: Unable to download JSON metadata: HTTP Error 404: Not Found (caused by <HTTPError 404: Not Found>)",
      ),
    ],
    follows: { sees: "gone", again: "never", others: "go on" },
  },
  {
    name: "Bandcamp's check for bots",
    source: "yt-dlp issues 18029 and 17618",
    link: "https://arroxy-example.bandcamp.com/album/a-walk",
    other: "https://arroxy-example.bandcamp.com/album/a-swim",
    said: [
      ytdlp(
        `ERROR: [Bandcamp:album] a-walk: Got client challenge webpage response with chrome-152:windows-10${REPORT}`,
      ),
    ],
    follows: { sees: "turned_away", again: 30, others: "go on" },
  },
  {
    name: "a page its site changed",
    source: "yt-dlp issue 17410",
    link: "https://arroxy-example.bandcamp.com/album/a-walk",
    other: "https://arroxy-example.bandcamp.com/album/a-swim",
    said: [ytdlp(`ERROR: [Bandcamp:album] a-walk: Unable to extract tralbum data${REPORT}`)],
    follows: { sees: "page_unread", again: 60, others: "go on" },
  },
  {
    name: "a TikTok post that is removed or kept from this address",
    source: "yt-dlp issue 16605; gallery-dl's words for the same status, from its code",
    link: "https://www.tiktok.com/@arroxy-example/video/7400000000000000001",
    other: "https://www.tiktok.com/@arroxy-example/video/7400000000000000002",
    said: [
      ytdlp(
        "ERROR: [TikTok] 7400000000000000001: Your IP address is blocked from accessing this post",
      ),
      {
        by: "gallery-dl",
        stderr: [
          "[tiktok][error] https://www.tiktok.com/@arroxy-example/video/7400000000000000001: Requested post not available",
        ],
        exit: 0,
      },
    ],
    follows: { sees: "gone_or_closed", again: "never", others: "go on" },
  },
  {
    name: "a Patreon post for paying members",
    source: "yt-dlp issues 17010 and 10013",
    link: "https://www.patreon.com/posts/a-walk-100000001",
    other: "https://www.patreon.com/posts/a-swim-100000002",
    said: [ytdlp("ERROR: [patreon] 100000001: You do not have access to this post")],
    follows: { sees: "sign_in/members", again: "never", others: "go on" },
  },
  {
    name: "a Patreon post the person's own membership doesn't cover",
    source: "yt-dlp issue 17010",
    link: "https://www.patreon.com/posts/a-walk-100000001",
    other: "https://www.patreon.com/posts/a-swim-100000002",
    account: "patreon",
    said: [ytdlp("ERROR: [patreon] 100000001: You do not have access to this post")],
    follows: { sees: "sign_in/account_members", again: "never", others: "go on" },
  },
  {
    name: "Reddit's block page, which everyone without an account gets",
    source:
      "yt-dlp issue 18066; gallery-dl's: packages/engine-gallerydl/test/captured/reddit-network-block.json",
    link: "https://www.reddit.com/r/walks/comments/1p0000/a_walk/",
    other: "https://www.reddit.com/r/walks/comments/1p0001/a_swim/",
    said: [
      galleryDl("AbortExtraction", '"You\'ve been blocked by network security."'),
      ytdlp(`ERROR: [Reddit] 1p0000: Account authentication is required.${COOKIES}`),
    ],
    follows: { sees: "sign_in/sign_in", again: "never", others: "go on" },
  },
  {
    name: "a Reddit post of text alone",
    source: "yt-dlp issue 12987",
    link: "https://www.reddit.com/r/walks/comments/1p0000/a_walk/",
    other: "https://www.reddit.com/r/walks/comments/1p0001/a_swim/",
    said: [
      { by: "gallery-dl", stdout: [], exit: 0 },
      ytdlp("ERROR: [Reddit] 1p0000: No media found"),
    ],
    follows: { sees: "nothing_signed_out", again: "never", others: "go on" },
  },
  {
    name: "a Bilibili video that is removed or closed in this country",
    source: "yt-dlp issue 11717",
    link: "https://www.bilibili.com/video/BV1aB4y1c7dE",
    other: "https://www.bilibili.com/video/BV1aB4y1c7dF",
    said: [
      ytdlp(
        "ERROR: [BiliBili] 1aB4y1c7dE: This video may be deleted or geo-restricted. You might want to try a VPN or a proxy server (with --proxy)",
      ),
    ],
    follows: { sees: "site_answered", again: "never", others: "go on" },
  },
  {
    name: "Tumblr's allowance for everyone is spent",
    source: "gallery-dl issue 9780",
    link: "https://arroxy-example.tumblr.com/post/800000000000000001/a-walk",
    other: "https://arroxy-example.tumblr.com/post/800000000000000002/a-swim",
    said: [
      galleryDl(
        "AbortExtraction",
        `Aborting - Rate limit will reset at ${new Date(START / 1000 + 3 * 3600_000).toTimeString().slice(0, 8)}`,
      ),
      ytdlp("ERROR: [Tumblr] 800000000000000001: No video could be found in this post"),
    ],
    follows: { sees: "allowance", again: 180, others: "go on" },
  },
  {
    name: "Imgur asks to slow down",
    source: "gallery-dl issue 1386",
    link: "https://imgur.com/aBcDeF1",
    other: "https://imgur.com/aBcDeF2",
    said: [
      galleryDl(
        "HttpError",
        "'429 Unknown Error' for 'https://api.imgur.com/post/v1/media/aBcDeF1'",
      ),
    ],
    follows: { sees: "cooldown", again: 15, others: "wait" },
  },
  {
    name: "Flickr asks to slow down with a web page, at which gallery-dl breaks",
    source:
      "hand-written from gallery-dl 1.32.23's flickr.py and urllib3's log line, after what both downloaders said of Flickr on 2027-01-01",
    link: "https://www.flickr.com/photos/arroxy-example/10000000001/",
    other: "https://www.flickr.com/photos/arroxy-example/10000000002/",
    said: [
      galleryDl(
        "TypeError",
        'can only concatenate str (not "bytes") to str',
        '[urllib3.connectionpool][debug] https://api.flickr.com:443 "GET /services/rest/?photo_id=10000000001&method=flickr.photos.getSizes&format=json&nojsoncallback=1 HTTP/1.1" 429 None',
      ),
      ytdlp(
        "ERROR: [Flickr] 10000000001: Unable to download webpage: HTTP Error 502: Bad Gateway (caused by <HTTPError 502: Bad Gateway>)",
      ),
    ],
    follows: { sees: "cooldown", again: 15, others: "wait" },
  },
  {
    name: "Pinterest cuts every connection",
    source: "gallery-dl issue 6273",
    link: "https://www.pinterest.com/pin/100000000000000001/",
    other: "https://www.pinterest.com/pin/100000000000000002/",
    said: [
      galleryDl(
        "HttpError",
        "ConnectionError: ('Connection aborted.', ConnectionResetError(10054, 'An existing connection was forcibly closed by the remote host', None, 10054, None))",
      ),
    ],
    silent: true,
    // The core checks the site itself until it answers, and starts no downloader.
    follows: { sees: "no_answer", again: "never", others: "wait" },
  },
  {
    name: "a SoundCloud track that plays only a preview",
    source:
      "hand-written after what yt-dlp 2026.12.12 prints of a track for subscribers, measured signed out on 2026-12-24",
    link: "https://soundcloud.com/arroxy-example/a-walk",
    other: "https://soundcloud.com/arroxy-example/a-swim",
    said: [
      {
        by: "yt-dlp",
        stdout: [
          JSON.stringify({
            id: "100000001",
            title: "A walk",
            duration: 30,
            extractor: "soundcloud",
            extractor_key: "Soundcloud",
            webpage_url: "https://soundcloud.com/arroxy-example/a-walk",
            formats: [
              {
                format_id: "http_mp3_0_1_preview",
                url: "https://media.example.org/a-walk.mp3",
                ext: "mp3",
                acodec: "mp3",
                vcodec: "none",
                protocol: "http",
                abr: 128,
                preference: -10,
              },
            ],
          }),
        ],
        exit: 0,
      },
    ],
    follows: { sees: "preview_only", again: "never", others: "go on" },
  },
  {
    name: "YouTube shows a video and then refuses its file",
    source: "yt-dlp issue 18323",
    ...youtube,
    said: [
      {
        by: "yt-dlp",
        stdout: [
          JSON.stringify({
            id: "aBcDeFgHiJk",
            title: "A walk",
            duration: 60,
            extractor: "youtube",
            extractor_key: "Youtube",
            webpage_url: "https://www.youtube.com/watch?v=aBcDeFgHiJk",
            formats: [
              {
                format_id: "18",
                url: "https://media.example.org/a-walk.mp4",
                ext: "mp4",
                acodec: "mp4a.40.2",
                vcodec: "avc1.42001E",
                protocol: "https",
                width: 640,
                height: 360,
                filesize: 1_000_000,
              },
            ],
          }),
        ],
        exit: 0,
      },
    ],
    fetched: ytdlp("ERROR: unable to download video data: HTTP Error 403: Forbidden"),
    follows: { sees: "failing", again: "soon", others: "go on" },
  },
];
