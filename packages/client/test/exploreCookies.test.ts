import { expect, it } from "vitest";
import type { ExploreCookie } from "../src/explore.ts";
import { groupCookies, siteOfDomain } from "../src/exploreCookies.ts";

const c = (name: string, domain: string): ExploreCookie => ({
  name,
  domain,
  path: "/",
  secure: true,
  httpOnly: false,
});

it("names the site a cookie's domain belongs to", () => {
  expect(siteOfDomain(".www.youtube.com")).toBe("youtube.com");
  expect(siteOfDomain("accounts.google.com")).toBe("google.com");
  expect(siteOfDomain(".news.bbc.co.uk")).toBe("bbc.co.uk");
  expect(siteOfDomain("192.168.0.2")).toBe("192.168.0.2");
});

it("groups cookies by site in name order, a site's cookies by name", () => {
  const sites = groupCookies([
    c("b", ".youtube.com"),
    c("a", "www.youtube.com"),
    c("x", "bank.example.com"),
  ]);
  expect(sites.map((s) => [s.site, s.cookies.map((k) => k.name)])).toEqual([
    ["example.com", ["x"]],
    ["youtube.com", ["a", "b"]],
  ]);
});

it("a search keeps a site matching by name whole and otherwise the cookies matching by name", () => {
  const jar = [c("SID", ".youtube.com"), c("PREF", ".youtube.com"), c("sid", ".bank.com")];
  expect(groupCookies(jar, "YOUTUBE")[0]!.cookies).toHaveLength(2);
  const found = groupCookies(jar, "sid");
  expect(found.map((s) => [s.site, s.cookies.length])).toEqual([
    ["bank.com", 1],
    ["youtube.com", 1],
  ]);
  expect(groupCookies(jar, "zzz")).toEqual([]);
});
