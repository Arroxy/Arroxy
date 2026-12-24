// What of a download's link a report carries once the person said yes
// (reportLink.ts), read with the app's own site rules.  Every link here is
// hand-written, modeled on how each site writes such a link.

import { describe, expect, it } from "vitest";
import { siteRules } from "../src/sites.ts";

const { linkForReport } = siteRules({ fixture: false });

describe("on a site Arroxy knows, a report's link is the shortest that names the same video or list", () => {
  it.each([
    ["https://youtu.be/dQw4w9WgXcQ?si=AbCdEfGhIjKlMnOp&t=42", "https://youtu.be/dQw4w9WgXcQ"],
    [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLxyz&pp=abc",
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLxyz",
    ],
    ["https://www.youtube.com/@fixturewood/videos", "https://www.youtube.com/@fixturewood/videos"],
    [
      "https://www.tiktok.com/@ann/video/7123456789012345678?sender_device=pc",
      "https://www.tiktok.com/@ann/video/7123456789012345678",
    ],
    // An unlisted video's key, in the path and as a parameter.
    ["https://vimeo.com/123456789/abcdef1234", "https://vimeo.com/123456789"],
    [
      "https://player.vimeo.com/video/123456789?h=abcdef1234",
      "https://player.vimeo.com/video/123456789",
    ],
    ["https://soundcloud.com/ann/song/s-AbCdEfGhIjK", "https://soundcloud.com/ann/song"],
    [
      "https://soundcloud.com/ann/song?secret_token=s-AbCdEfGhIjK",
      "https://soundcloud.com/ann/song",
    ],
    [
      "https://www.instagram.com/reel/C0deX_1/?igsh=abcdef==",
      "https://www.instagram.com/reel/C0deX_1/",
    ],
    ["https://imgur.com/gallery/fog-AbCdEfG", "https://imgur.com/gallery/fog-AbCdEfG"],
    ["https://x.com/ann/media", "https://x.com/ann/media"],
    ["https://www.instagram.com/fernando/", "https://www.instagram.com/fernando/"],
    [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=WL&index=3",
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    ],
    [
      "https://www.reddit.com/r/formula1/comments/1abcde/a_title/",
      "https://www.reddit.com/r/formula1/comments/1abcde",
    ],
    ["https://www.reddit.com/r/pics/top", "https://www.reddit.com/r/pics/top"],
    [
      "https://www.reddit.com/r/history/comments/1abcde/a_title/?share_id=x",
      "https://www.reddit.com/r/history/comments/1abcde",
    ],
  ])("%s", (link, said) => {
    expect(linkForReport(link)).toBe(said);
  });
});

describe("on a known site with no rule, a report's link goes when it ends in a title of four words or more, less its parameters", () => {
  it.each([
    [
      "https://moewalls.com/anime/girl-in-rain-live-wallpaper/?ref=ann",
      "https://moewalls.com/anime/girl-in-rain-live-wallpaper/",
    ],
    [
      "https://www.moewalls.com/2026/12/23/a-day-in-kyiv-1080p.html#access_token=abc",
      "https://www.moewalls.com/2026/12/23/a-day-in-kyiv-1080p.html",
    ],
    [
      "https://moewalls.com/video/осінь-у-старому-києві",
      "https://moewalls.com/video/осінь-у-старому-києві",
    ],
  ])("%s", (link, said) => {
    expect(linkForReport(link)).toBe(new URL(said).href);
  });
});

describe("in any doubt, a report's link reads as its site only", () => {
  it.each([
    // A password or a token, wherever it stands.
    "https://ann:pass@moewalls.com/video/12",
    "https://moewalls.com/go/https://ann:pass@other.com/x",
    "https://moewalls.com/go/https%3A%2F%2Fann%3Apass%40other.com%2Fx",
    "https://moewalls.com/go/ann%252540other.com",
    "https://moewalls.com/a/b;jsessionid=abc/c",
    "https://moewalls.com/%E0%A4%A",
    "https://moewalls.com/password/hunter/clip",
    "https://moewalls.com/token=abc/clip.mp4",
    "https://moewalls.com/token:abc/clip.mp4",
    "https://moewalls.com/private/ann/feed.xml",
    "https://moewalls.com/clip-token-abc123xyz.mp4",
    "https://moewalls.com/clip/kxvqzrtp",
    "https://moewalls.com/clip/7H2K-9QXD-4MPL",
    "https://moewalls.com/clip/aB3dE5",
    "https://moewalls.com/v/550e8400-e29b-41d4-a716-446655440000",
    "https://moewalls.com/hls/3f786850e387550fdab836ed7e6dc881/clip.m3u8",
    "https://moewalls.com/video/98765432/12345678",
    "https://moewalls.com/watch?v=x7K-9aQ_2bR",
    "https://moewalls.com/feed.xml?auth=abc",
    "https://moewalls.com/clip.mp4?Expires=1&Signature=abc&Key-Pair-Id=K",
    "https://moewalls.com/clip.mp4?X-Amz-Date=1",
    // An address inside the path, or a host that may name a person.
    "https://moewalls.com/proxy/192.168.1.5/clip",
    "https://moewalls.com/proxy/nas.local",
    "https://moewalls.com/proxy/nas.local/a-day-in-kyiv",
    // A word or a number could be a code, a login or a phone number.
    "https://moewalls.com/video/12",
    "https://moewalls.com/watch?v=clip12",
    "https://moewalls.com/verify/hunter42",
    "https://moewalls.com/meet/abc-defg-hij",
    "https://moewalls.com/live/annsmith/hunter/1234",
    "https://moewalls.com/call/a-day-in-kyiv-380501234567",
    // The person's own pages, and what they typed.
    "https://moewalls.com/search/ann-smith-wedding-video",
    "https://moewalls.com/home/family/ann-smith-wedding-video.mp4",
    "https://moewalls.com/share-link/ann-smith-wedding-video",
    "https://moewalls.com/video/reset-password-for-ann",
    "https://moewalls.com/szukaj/ann-smith-wedding-video",
    "https://moewalls.com/my/ann-smith-wedding-video",
    "https://moewalls.com/me/photos/ann-smith-wedding-video",
    "https://moewalls.com/video/my-private-wedding-video-kyiv",
    "https://moewalls.com/redeem/1234-5678-9012-3456",
    "https://moewalls.com/video/ann-smith-wedding-video-AB12-CD34",
    "https://moewalls.com/video/380-50-123-45-67",
    "https://moewalls.com/live/annsmith/hunter/a-day-in-old-kyiv.mp4",
    "https://moewalls.com/video/ann-smith-wedding-video-x7k2q9",
    "https://ann.moewalls.com/video/12",
    `https://moewalls.com/${"a-day/".repeat(400)}`,
  ])("%s", (link) => {
    expect(linkForReport(link)).toBe("https://moewalls.com/");
  });

  it.each([
    // Only for those it was shared with, on sites with a rule.
    ["https://vm.tiktok.com/ZMabcdefg/", "tiktok.com"],
    ["https://www.reddit.com/r/pics/s/AbCdEfGhIj", "reddit.com"],
    ["https://on.soundcloud.com/kJ8sdQz", "soundcloud.com"],
    ["https://www.dailymotion.com/video/k5Ab3dEfGh1jKlMnOpQ", "dailymotion.com"],
    ["https://dai.ly/k5Ab3dEfGh1jKlMnOpQ", "dai.ly"],
    ["https://www.instagram.com/p/C0deX_1abcdeAbCdEfGhIjKlMnOpQrSt/", "instagram.com"],
    ["https://vimeo.com/event/1234567/embed/abcdef1234", "vimeo.com"],
    ["https://vk.com/videos123?z=video123_456239017%2Fa1b2c3d4e5f6a7b8c9", "vk.com"],
    ["https://imgur.com/a/AbCdEfG", "imgur.com"],
    ["https://imgur.com/AbCdEfG", "imgur.com"],
    ["https://www.facebook.com/groups/123/posts/abcdef0123/456", "facebook.com"],
    ["https://www.facebook.com/ann/videos/anykeyhere123XYZ/1234567890", "facebook.com"],
    // The person's own pages.
    ["https://soundcloud.com/discover/sets/weekly::annsmith", "soundcloud.com"],
    ["https://soundcloud.com/messages/annsmith", "soundcloud.com"],
    ["https://www.youtube.com/playlist?list=LLabcdefghijklmnopqrstuv", "youtube.com"],
    ["https://www.youtube.com/playlist?list=WL", "youtube.com"],
    ["https://x.com/i/bookmarks", "x.com"],
    ["https://x.com/ann/likes", "x.com"],
    ["https://x.com/ann/%6Cikes", "x.com"],
    ["https://x.com/messages/12345678-87654321", "x.com"],
    ["https://www.reddit.com/user/ann/saved", "reddit.com"],
    ["https://www.instagram.com/ann/saved/all-posts/", "instagram.com"],
    ["https://www.instagram.com/direct/t/110012345678/", "instagram.com"],
    ["https://www.facebook.com/messages/t/100012345", "facebook.com"],
    ["https://bsky.app/saved", "bsky.app"],
    ["https://vimeo.com/watchlater", "vimeo.com"],
    ["https://www.dropbox.com/home/Family/ann-smith-wedding-video.mp4", "dropbox.com"],
    // What a person typed.
    ["https://x.com/search?q=ann+smith+wedding", "x.com"],
    ["https://bsky.app/search?q=ann+smith+wedding", "bsky.app"],
    ["https://www.reddit.com/r/pics/search?q=ann+smith&sort=new", "reddit.com"],
    ["https://www.tumblr.com/search/annsmith", "tumblr.com"],
    ["https://vimeo.com/search/annsmith", "vimeo.com"],
    ["https://www.dailymotion.com/search/annsmith/videos", "dailymotion.com"],
    ["https://www.youtube.com/results?search_query=ann+smith+wedding", "youtube.com"],
    ["https://www.youtube.com/hashtag/annsmithwedding", "youtube.com"],
    // Any other site may be someone's own, and a file host's link its only key.
    ["https://example.org/live/ann/hunter/1234.ts", "example.org"],
    ["https://media.smithfamily.net/Videos/birthday.mp4", "smithfamily.net"],
    ["https://jo.duckdns.org/clip.mp4", "duckdns.org"],
    ["https://media.ddns.net/clip", "ddns.net"],
    ["https://www.dropbox.com/s/ab12/video.mp4?dl=0", "dropbox.com"],
    ["https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrSt/view", "google.com"],
    ["https://1drv.ms/v/s!AbCd", "1drv.ms"],
    ["https://bit.ly/3xYzAbC", "bit.ly"],
    ["https://bit.ly/ann-smith-wedding-video", "bit.ly"],
    ["https://www.linkedin.com/in/ann-marie-smith-jones", "linkedin.com"],
    ["https://www.cda.pl/video/show/ann_smith_wedding_video", "cda.pl"],
    ["https://hp.sharepoint.com/sites/finance/the-new-budget-meeting.mp4", "sharepoint.com"],
    ["https://telegra.ph/Ann-Smith-Wedding-Video-12-23", "telegra.ph"],
    ["https://bunkr.cr/v/ann-smith-wedding-video.mp4", "bunkr.cr"],
    ["https://zoom.us/j/1234567890", "zoom.us"],
    ["https://t.me/joinchat/AbcdefGh", "t.me"],
    ["https://pixeldrain.com/u/AbCdEfGh", "pixeldrain.com"],
    ["https://streamable.com/abc123/Zx9Kq", "streamable.com"],
  ])("%s", (link, site) => {
    expect(linkForReport(link)).toBe(`https://${site}/`);
  });
});

it.each([
  "http://192.168.1.5/clip",
  "http://2130706433/clip",
  "http://[::1]/clip",
  "http://nas/clip",
  "https://jellyfin.local/clip",
  "https://example.com:8443/clip",
  "https://ann:pass@192.168.1.5/clip",
  "ftp://example.com/clip",
  "file:///home/ann/clip.mp4",
  "magnet:?xt=urn:btih:3f786850e387550fdab836ed7e6dc881de23001b",
  "clip",
])("no link goes for one that isn't a public site's: %s", (link) => {
  expect(linkForReport(link)).toBeUndefined();
});
