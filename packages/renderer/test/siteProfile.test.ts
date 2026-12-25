// The add bar's profile line, from the plan the core answers for the
// paste's links: hand-written plans modeled on `plan`'s `profileFrom` and `line`.
import { expect, it } from "vitest";
import { profileLine } from "../src/view/siteProfile.ts";

type Line = { readonly site?: string; readonly profile: string; readonly from: string };
/** A link that gets its line's profile, or `pick`, the one picked for it. */
const link = (url: string, line: Line, pick?: string) => ({
  input: { site: line.site, input: { _tag: "link", url } },
  profile: { key: pick ?? line.profile },
  profileFrom: pick === undefined ? line.from : "download",
  line,
});
const lineOf = (planned: ReadonlyArray<object>, rows: ReadonlyArray<object> = []) =>
  profileLine(planned as never, rows as never);

const reel = "https://www.instagram.com/reel/C9xQ2/";
const song = "https://music.youtube.com/watch?v=x";
const video = "https://www.youtube.com/watch?v=x";
const music: Line = { site: "music.youtube", profile: "builtin.audio", from: "music" };
const yours = (site: string): Line => ({ site, profile: "builtin.1080p", from: "yours" });

it("links whose lines give them different profiles each show theirs, and links that get the same one show it once, with its line only where one line gave it to all", () => {
  expect(lineOf([link(song, music), link(video, yours("youtube"))])).toEqual({
    kind: "perSite",
    sites: [
      { key: "music.youtube", profile: "builtin.audio", from: "music", links: 1 },
      { key: "youtube", profile: "builtin.1080p", from: "yours", links: 1 },
    ],
  });
  expect(lineOf([link(video, yours("youtube")), link(reel, yours("instagram"))])).toMatchObject({
    kind: "one",
    profile: "builtin.1080p",
    from: "yours",
  });
  expect(
    lineOf([
      link(video, yours("youtube")),
      link(reel, { site: "instagram", profile: "builtin.1080p", from: "site" }),
    ]),
  ).toMatchObject({ kind: "one", profile: "builtin.1080p", from: undefined });
});

it("a profile picked for links of several sites is a pick though one's own line gives it too, and can be kept for none of them", () => {
  const picked = [
    { ...link(song, music, "builtin.audio"), profileFrom: "music" },
    link(video, yours("youtube"), "builtin.audio"),
  ];
  expect(lineOf(picked)).toMatchObject({
    from: "download",
    gets: undefined,
    keeps: [],
  });
});

it("a link looked up shows the profile its download has, which the look-up can change to the one for a link that holds only sound", () => {
  const sound = { site: "vimeo", profile: "builtin.audio", from: "sound" };
  const url = "https://vimeo.com/1";
  const row = { input: { url }, readsProfile: "builtin.audio", profileFrom: "sound", line: sound };
  expect(lineOf([link(url, yours("vimeo"))], [row])).toMatchObject({
    kind: "one",
    profile: "builtin.audio",
    from: "sound",
  });
});
