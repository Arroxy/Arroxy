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
const remembered = (...sites: ReadonlyArray<[string, string, string]>) =>
  sites.map(([site, host, profile]) => ({
    ref: { _tag: "site", site },
    hosts: [host],
    spec: { profile },
  })) as never;

const insta = "https://www.instagram.com/reel/C9xQ2/";

it("before any link the bar shows the draft's profile, with no box", () => {
  expect(
    profileLine(plans({ profile: { key: "builtin.1080p" }, profileFrom: "yours" }), []),
  ).toEqual({ kind: "one", profile: "builtin.1080p", from: "yours", sites: [], box: undefined });
});

it("one link names its site by its host, without www, and the box is ticked only when the profile is the site's", () => {
  expect(profileLine(plans(link("instagram", insta, "builtin.1080p", "yours")), [])).toEqual({
    kind: "one",
    profile: "builtin.1080p",
    from: "yours",
    sites: [{ key: "instagram", host: "instagram.com", profile: "builtin.1080p", from: "yours" }],
    box: "off",
  });
  const kept = profileLine(
    plans(link("instagram", insta, "builtin.images", "site")),
    remembered(["instagram", "instagram.com", "builtin.images"]),
  );
  expect(kept).toMatchObject({ kind: "one", from: "site", box: "on" });
  expect(kept.sites).toEqual([
    {
      key: "instagram",
      host: "instagram.com",
      remembered: "builtin.images",
      profile: "builtin.images",
      from: "site",
    },
  ]);
  // An exception: picked for this download while the site keeps another.
  expect(
    profileLine(
      plans(link("instagram", insta, "builtin.audio", "download")),
      remembered(["instagram", "instagram.com", "builtin.images"]),
    ),
  ).toMatchObject({ kind: "one", profile: "builtin.audio", from: "download", box: "off" });
});

it("several sites with one profile show it once; sites that differ, or only some remembering theirs, show Per site with a read-only box", () => {
  const three = [
    link("instagram", insta, "builtin.1080p", "yours"),
    link("youtube", "https://www.youtube.com/watch?v=x", "builtin.1080p", "yours"),
    link("tiktok", "https://www.tiktok.com/@mira/video/1", "builtin.1080p", "yours"),
  ];
  const none = profileLine(plans(...three), []);
  expect(none).toMatchObject({ kind: "one", profile: "builtin.1080p", from: "yours", box: "off" });
  expect(none.sites.map((s) => s.host)).toEqual(["instagram.com", "youtube.com", "tiktok.com"]);
  const mixed = profileLine(
    plans(
      link("instagram", insta, "builtin.images", "site"),
      link("youtube", "https://www.youtube.com/watch?v=x", "builtin.720p", "site"),
      three[2]!,
    ),
    [],
  );
  expect(mixed).toMatchObject({ kind: "perSite", box: "some" });
  expect(mixed.sites.map((s) => [s.host, s.profile, s.from])).toEqual([
    ["instagram.com", "builtin.images", "site"],
    ["youtube.com", "builtin.720p", "site"],
    ["tiktok.com", "builtin.1080p", "yours"],
  ]);
  // One profile, but only one of two sites keeps it: still Per site.
  expect(
    profileLine(plans(link("instagram", insta, "builtin.1080p", "site"), three[1]!), []),
  ).toMatchObject({ kind: "perSite", box: "some" });
  // Two links of one site are one site.
  expect(
    profileLine(plans(three[0]!, link("instagram", `${insta}?b`, "builtin.1080p", "yours")), [])
      .sites,
  ).toHaveLength(1);
});
