// The add bar's profile line, from the plan the core answers for the
// paste's links: hand-written plans modeled on `plan`'s `profileFrom`.
import { expect, it } from "vitest";
import { profileLine } from "../src/view/siteProfile.ts";

type From = "download" | "site" | "yours";
const link = (site: string, url: string, profile: string, from: From) => ({
  input: { site, cleaned: url },
  profile: { key: profile },
  profileFrom: from,
});
const plans = (...ps: ReadonlyArray<object>) => ps as never;

const insta = "https://www.instagram.com/reel/C9xQ2/";

it("before any link the bar shows the draft's profile, with no box", () => {
  expect(
    profileLine(plans({ profile: { key: "builtin.1080p" }, profileFrom: "yours" }), [], []),
  ).toEqual({ kind: "one", profile: "builtin.1080p", from: "yours", sites: [], box: undefined });
});

it("several sites with one profile show it once; sites that differ, or only some remembering theirs, show Per site; the Remember box is there only while every link is of one site", () => {
  const three = [
    link("instagram", insta, "builtin.1080p", "yours"),
    link("youtube", "https://www.youtube.com/watch?v=x", "builtin.1080p", "yours"),
    link("tiktok", "https://www.tiktok.com/@mira/video/1", "builtin.1080p", "yours"),
  ];
  const none = profileLine(plans(...three), [], []);
  expect(none).toMatchObject({
    kind: "one",
    profile: "builtin.1080p",
    from: "yours",
    box: undefined,
  });
  expect(none.sites.map((s) => s.host)).toEqual(["instagram.com", "youtube.com", "tiktok.com"]);
  const mixed = profileLine(
    plans(
      link("instagram", insta, "builtin.images", "site"),
      link("youtube", "https://www.youtube.com/watch?v=x", "builtin.720p", "site"),
      three[2]!,
    ),
    [],
    [],
  );
  expect(mixed).toMatchObject({ kind: "perSite" });
  expect(mixed.sites.map((s) => [s.host, s.profile, s.from])).toEqual([
    ["instagram.com", "builtin.images", "site"],
    ["youtube.com", "builtin.720p", "site"],
    ["tiktok.com", "builtin.1080p", "yours"],
  ]);
  // One profile, but only one of two sites keeps it: still Per site.
  expect(
    profileLine(plans(link("instagram", insta, "builtin.1080p", "site"), three[1]!), [], []),
  ).toMatchObject({ kind: "perSite" });
  // Two links of one site are one site, which can remember the profile, and does or doesn't yet.
  const pair = (from: From) =>
    profileLine(
      plans(
        link("instagram", insta, "builtin.1080p", from),
        link("instagram", `${insta}?b`, "builtin.1080p", from),
      ),
      [],
      [],
    );
  expect(pair("yours")).toMatchObject({ box: "off", sites: [{ host: "instagram.com" }] });
  expect(pair("site")).toMatchObject({ box: "on", sites: [{ host: "instagram.com" }] });
  // Sites that all remember one profile show it once, and still have no box.
  expect(
    profileLine(
      plans(
        link("instagram", insta, "builtin.1080p", "site"),
        link("youtube", "https://www.youtube.com/watch?v=x", "builtin.1080p", "site"),
      ),
      [],
      [],
    ),
  ).toMatchObject({ kind: "one", from: "site", box: undefined });
});

it("a site is named by its own host, not the link's, before it remembers a profile", () => {
  const short = link("youtube", "https://youtu.be/x", "builtin.1080p", "yours");
  const youtube = {
    ref: { site: "youtube" },
    hosts: ["youtube.com", "m.youtube.com", "youtu.be", "music.youtube.com"],
  };
  expect(profileLine(plans(short), [], [youtube] as never).sites[0]?.host).toBe("youtube.com");
});
