import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "vitest";
import { type Platform, readVersion } from "../../packages/manifest/src/manifest.ts";
import { isCopyleft, type Sources } from "./sources.ts";

const pins = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, "pins.json"), "utf8"),
) as Record<
  string,
  {
    version: string;
    licence?: string;
    workspace?: string;
    platforms?: Record<string, { files: Record<string, string>; env?: Record<string, string> }>;
  }
>;
const sources = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, "sources.json"), "utf8"),
) as Sources;

// yt-dlp's FFmpeg verifies TLS and has no certificate authorities of its own
// on macOS: the engine hands it the file yt-dlp trusts, which build.ts finds
// in the archive only when a platform lists it.
it("pins.json lists yt-dlp's certificate authorities on every platform", () => {
  const platforms = Object.entries(pins["yt-dlp"]!.platforms!);
  expect(platforms.length).toBeGreaterThan(0);
  for (const [platform, pin] of platforms)
    expect(pin.files["ca-certificates"], platform).toBe("_internal/certifi/cacert.pem");
});

// The pinned name is one for all computers, and people read their own part of it.
it("FFmpeg's pinned version reads as the plain number of each computer's own build, a Mac's as Jellyfin's", () => {
  const { version, platforms } = pins["ffmpeg"]! as unknown as {
    readonly version: string;
    readonly platforms: Record<
      string,
      { readonly assets: ReadonlyArray<{ readonly url: string }> }
    >;
  };
  expect(Object.keys(platforms).length).toBeGreaterThan(0);
  for (const [platform, { assets }] of Object.entries(platforms)) {
    const read = readVersion("ffmpeg", version, platform as Platform);
    expect(read, platform).toMatch(/^\d+(\.\d+)+$/);
    if (platform.startsWith("darwin-"))
      expect(assets[0]!.url, platform).toContain(`/jellyfin-ffmpeg_${read}-`);
    else expect(version, platform).toMatch(new RegExp(`^${read.replaceAll(".", "\\.")}-`));
  }
});

// build.ts refuses a copyleft licence with no source, but only a licence
// pins.json names: a tool pinned with none would ship without its source.
// A script of Arroxy's own needs no pinned source: build.ts packs its
// package as its source.
it("pins.json names the licence of every tool, and sources.json the source of each copyleft one not built from Arroxy's repository, for the version pinned", () => {
  const tools = Object.entries(pins);
  expect(tools.some(([, pin]) => pin.workspace === undefined)).toBe(true);
  for (const [tool, pin] of tools) {
    expect(pin.licence, `${tool}'s licence`).toEqual(expect.any(String));
    if (pin.workspace === undefined && isCopyleft(pin.licence ?? "")) {
      expect(sources[tool]?.version, `${tool}'s source's version`).toBe(pin.version);
      expect(sources[tool]?.items.length ?? 0, `${tool}'s source items`).toBeGreaterThan(0);
    }
  }
});

it("sources.json holds a source only for a tool and version pins.json pins", () => {
  expect(Object.keys(sources).length).toBeGreaterThan(0);
  for (const [tool, source] of Object.entries(sources))
    expect(pins[tool]?.version, `${tool}'s pin`).toBe(source.version);
});

// A redirector sends each fetch to a mirror it draws then, so whether a
// build can fetch a file rests on hosts no one picked: one drawn mirror that
// serves an incomplete certificate chain fails the whole build.  The SHA-256
// keeps any host honest, so a file is fetched from a host that serves it
// itself.
const redirectors: Record<string, string> = {
  "ftpmirror.gnu.org": "ftp.gnu.org",
  "download.savannah.gnu.org": "download-mirror.savannah.gnu.org",
  "download.savannah.nongnu.org": "download-mirror.savannah.gnu.org",
  "downloads.sourceforge.net":
    "the project's git or Subversion on git.code.sf.net or svn.code.sf.net",
};
const urlsIn = (value: unknown): string[] =>
  typeof value !== "object" || value === null
    ? []
    : Object.entries(value).flatMap(([key, v]) =>
        key === "url" && typeof v === "string" ? [v] : urlsIn(v),
      );

it("pins.json and sources.json fetch no file through a redirector that draws a mirror per fetch", () => {
  const urls = [...urlsIn(pins), ...urlsIn(sources)];
  expect(urls.length).toBeGreaterThan(0);
  for (const url of urls) {
    const host = new URL(url).host;
    expect(redirectors[host], `${url}: fetch it from ${redirectors[host]}`).toBeUndefined();
  }
});

// A pin's environment names files of the archive by `${dir}`: one the archive
// lacks makes the variable point at nothing, and a setting like OPENSSL_CONF
// then fails open, so each is a file the pin's `files` names, which build.ts
// checks the archive holds and the install check covers.
it("pins.json's environments name only files the pin lists", () => {
  let seen = 0;
  for (const [tool, pin] of Object.entries(pins))
    for (const [platform, build] of Object.entries(pin.platforms ?? {}))
      for (const [name, value] of Object.entries(build.env ?? {})) {
        seen++;
        const rel = value.startsWith("${dir}/") ? value.slice("${dir}/".length) : undefined;
        expect(Object.values(build.files), `${tool} ${platform} ${name}`).toContain(rel);
      }
  expect(seen).toBeGreaterThan(0);
});

// Node reads `OPENSSL_CONF` too when yt-dlp's environment brings it, but only
// the file's `nodejs_conf` section, which this file has none of.
it("runs Node with the OpenSSL configuration set, as yt-dlp's environment can bring it", () => {
  const out = execFileSync(
    process.execPath,
    ["-e", "require('node:tls').createSecureContext(); console.log('ok')"],
    {
      encoding: "utf8",
      env: { ...process.env, OPENSSL_CONF: path.join(import.meta.dirname, "ffmpeg-openssl.cnf") },
    },
  );
  expect(out.trim()).toBe("ok");
});
