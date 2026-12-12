// The order of downloaders Sites' tests run under unless a test sets its
// own: hand-written, modeled on scripts/tools/orders.json as it stood
// before the census measured it, each site's one downloader per shape but
// Instagram's and Tumblr's (yt-dlp second for a post and a video, while
// gallery-dl's shared key is spent), so a ladder's behavior is tested on an order that holds
// still while the measured one changes.

export const testOrders = {
  instagram: {
    item: { anonymous: ["yt-dlp"], signed_in: ["gallery-dl", "yt-dlp"] },
    list: { anonymous: ["gallery-dl", "yt-dlp"], signed_in: ["gallery-dl"] },
    video: { anonymous: ["yt-dlp"], signed_in: ["yt-dlp"] },
  },
  x: {
    item: { anonymous: ["gallery-dl"], signed_in: ["gallery-dl"] },
    list: { anonymous: ["gallery-dl"], signed_in: ["gallery-dl"] },
    video: { anonymous: ["yt-dlp"], signed_in: ["yt-dlp"] },
  },
  reddit: {
    item: { anonymous: ["gallery-dl"], signed_in: ["gallery-dl"] },
    list: { anonymous: ["gallery-dl"], signed_in: ["gallery-dl"] },
    video: { anonymous: ["yt-dlp"], signed_in: ["yt-dlp"] },
  },
  tiktok: {
    item: { anonymous: ["gallery-dl"], signed_in: ["gallery-dl"] },
    list: { anonymous: ["gallery-dl"], signed_in: ["gallery-dl"] },
    video: { anonymous: ["yt-dlp"], signed_in: ["yt-dlp"] },
  },
  bluesky: {
    item: { anonymous: ["gallery-dl"] },
    list: { anonymous: ["gallery-dl"] },
    video: { anonymous: ["yt-dlp"] },
  },
  tumblr: {
    item: { anonymous: ["gallery-dl", "yt-dlp"] },
    list: { anonymous: ["gallery-dl"] },
    video: { anonymous: ["gallery-dl", "yt-dlp"] },
  },
  pixiv: {
    item: { anonymous: ["gallery-dl"] },
    list: { anonymous: ["gallery-dl"] },
    video: { anonymous: ["gallery-dl"] },
  },
  deviantart: {
    item: { anonymous: ["gallery-dl"], signed_in: ["gallery-dl"] },
    list: { anonymous: ["gallery-dl"], signed_in: ["gallery-dl"] },
    video: { anonymous: ["gallery-dl"], signed_in: ["gallery-dl"] },
  },
  imgur: {
    item: { anonymous: ["gallery-dl"], signed_in: ["gallery-dl"] },
    list: { anonymous: ["gallery-dl"], signed_in: ["gallery-dl"] },
    video: { anonymous: ["gallery-dl"], signed_in: ["gallery-dl"] },
  },
  mangadex: {
    item: { anonymous: ["gallery-dl"], signed_in: ["gallery-dl"] },
    list: { anonymous: ["gallery-dl"], signed_in: ["gallery-dl"] },
    video: { anonymous: ["gallery-dl"], signed_in: ["gallery-dl"] },
  },
  flickr: {
    item: { anonymous: ["gallery-dl"], signed_in: ["gallery-dl"] },
    list: { anonymous: ["gallery-dl"], signed_in: ["gallery-dl"] },
    video: { anonymous: ["gallery-dl"], signed_in: ["gallery-dl"] },
  },
  pinterest: {
    item: { anonymous: ["gallery-dl"], signed_in: ["gallery-dl"] },
    list: { anonymous: ["gallery-dl"], signed_in: ["gallery-dl"] },
    video: { anonymous: ["gallery-dl"], signed_in: ["gallery-dl"] },
  },
  scrolller: {
    item: { anonymous: ["gallery-dl"], signed_in: ["gallery-dl"] },
    list: { anonymous: ["gallery-dl"], signed_in: ["gallery-dl"] },
    video: { anonymous: ["gallery-dl"], signed_in: ["gallery-dl"] },
  },
};
