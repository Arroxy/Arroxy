// The real yt-dlp reads a local browser's cookie store for the Browser
// sign-in source: a profile the test made, never a person's,
// exported whole into a cookies.txt file with no request made; a profile
// with no store says why, and one whose cookies yt-dlp can't all decrypt
// says why it left them out.  Only CI and the arroxy dev sandbox run it,
// never a developer's own computer, since yt-dlp is a downloaded binary:
// `ARROXY_DEV_TOOLS` names the dev tools cache that `scripts/tools/build.ts`
// made.  Without it the suite fails, never skips.

import * as nodeFs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeAll, describe, expect, it } from "@effect/vitest";
import { NodeFileSystem } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { Spawner, type ToolRef } from "@arroxy/engine/values";
import { readBrowserCookies } from "../src/ytdlp.ts";
import { spawner, tempFolder, unpackTool } from "./tools.ts";

let ytdlpRef: ToolRef;
let scratch: string;

beforeAll(async () => {
  ytdlpRef = await unpackTool("yt-dlp");
  scratch = tempFolder("scratch");
});

// A Firefox profile holding these cookies.  Hand-written: its
// `cookies.sqlite` is modeled on Firefox's `moz_cookies` table (schema v12,
// Firefox 115 and later), with the columns yt-dlp reads.
const firefoxProfile = (
  cookies: ReadonlyArray<{ host: string; name: string; value: string; secure?: boolean }>,
) => {
  const dir = tempFolder("firefox");
  const db = new DatabaseSync(path.join(dir, "cookies.sqlite"));
  db.exec(`CREATE TABLE moz_cookies (id INTEGER PRIMARY KEY, originAttributes TEXT NOT NULL DEFAULT '',
    name TEXT, value TEXT, host TEXT, path TEXT, expiry INTEGER, lastAccessed INTEGER,
    creationTime INTEGER, isSecure INTEGER, isHttpOnly INTEGER, inBrowserElement INTEGER DEFAULT 0,
    sameSite INTEGER DEFAULT 0, rawSameSite INTEGER DEFAULT 0, schemeMap INTEGER DEFAULT 0)`);
  const insert = db.prepare(
    "INSERT INTO moz_cookies (name, value, host, path, expiry, isSecure, isHttpOnly) VALUES (?, ?, ?, '/', 4102444800, ?, 0)",
  );
  for (const c of cookies) insert.run(c.name, c.value, c.host, c.secure === true ? 1 : 0);
  db.close();
  return dir;
};

it.effect("exports a Firefox profile's whole cookie store as cookies.txt", () =>
  Effect.gen(function* () {
    const profile = firefoxProfile([
      { host: ".youtube.com", name: "SID", value: "yt-value", secure: true },
      { host: ".fixture.test", name: "fixture_session", value: "alice-1" },
    ]);
    const read = yield* readBrowserCookies(
      yield* Spawner,
      ytdlpRef,
      { name: "firefox", profile },
      scratch,
    );
    expect(read._tag).toBe("read");
    const text = read._tag === "read" ? read.text : "";
    expect(text).toContain(".youtube.com\tTRUE\t/\tTRUE\t4102444800\tSID\tyt-value");
    expect(text).toContain(".fixture.test\tTRUE\t/\tFALSE\t4102444800\tfixture_session\talice-1");
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(spawner, NodeFileSystem.layer))),
);

it.effect("a profile with no cookie store is unreadable, with yt-dlp's reason", () =>
  Effect.gen(function* () {
    const read = yield* readBrowserCookies(
      yield* Spawner,
      ytdlpRef,
      { name: "firefox", profile: tempFolder("empty-profile") },
      tempFolder("scratch"),
    );
    expect(read).toMatchObject({ _tag: "unreadable", reason: expect.stringMatching(/cookie/i) });
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(spawner, NodeFileSystem.layer))),
);

// A Chrome profile holding one cookie stored in the clear and one Chrome
// encrypted with a keyring's key (`v11`).  Hand-written: its `Cookies` is
// modeled on Chromium's cookie store (`meta` version 24), with the columns
// yt-dlp reads (cookies.py, `_extract_chrome_cookies`).  Linux alone: the
// read names the keyring yt-dlp falls back to with no desktop session
// (`basictext`, `chrome+basictext:<profile>`), which holds no key for
// `v11`; on macOS yt-dlp would ask the Keychain and on Windows DPAPI.
describe.runIf(process.platform === "linux")("a Chrome profile", () => {
  const chromeProfile = (profile: string) => {
    nodeFs.mkdirSync(profile, { recursive: true });
    const db = new DatabaseSync(path.join(profile, "Cookies"));
    db.exec(`CREATE TABLE meta (key TEXT NOT NULL UNIQUE PRIMARY KEY, value TEXT);
          INSERT INTO meta VALUES ('version', '24');
          CREATE TABLE cookies (host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB,
            path TEXT, expires_utc INTEGER, is_secure INTEGER)`);
    const insert = db.prepare("INSERT INTO cookies VALUES (?, ?, ?, ?, '/', 13700000000000000, 0)");
    insert.run(".fixture.test", "visible", "in-clear", new Uint8Array());
    insert.run(
      ".fixture.test",
      "hidden",
      "",
      new Uint8Array([...Buffer.from("v11"), ...new Uint8Array(32)]),
    );
    db.close();
    return profile;
  };
  it.effect(
    "a read that couldn't decrypt some cookies keeps the others and says the keyring gave no key",
    () =>
      Effect.gen(function* () {
        const profile = chromeProfile(tempFolder("chrome"));
        const read = yield* readBrowserCookies(
          yield* Spawner,
          ytdlpRef,
          { name: "chrome+basictext", profile },
          tempFolder("scratch"),
        );
        expect(read).toMatchObject({
          _tag: "read",
          text: expect.stringContaining("visible\tin-clear"),
          undecrypted: expect.stringMatching(/keyring.*cannot decrypt v11 cookies: no key found/),
        });
        expect(read._tag === "read" ? read.text : "").not.toContain("hidden");
      }).pipe(Effect.scoped, Effect.provide(Layer.merge(spawner, NodeFileSystem.layer))),
  );
  // Inside the Flatpak the core names the host's config folder, where
  // yt-dlp finds a Chrome-family browser with no profile named
  // (cookies.py, `_get_chromium_based_browser_settings`), since the
  // sandbox's own XDG_CONFIG_HOME is Arroxy's folder.
  it.effect("a read given a config folder finds Chrome's default profile in it", () =>
    Effect.gen(function* () {
      const configHome = tempFolder("config");
      chromeProfile(path.join(configHome, "google-chrome", "Default"));
      const read = yield* readBrowserCookies(
        yield* Spawner,
        ytdlpRef,
        { name: "chrome+basictext" },
        tempFolder("scratch"),
        configHome,
      );
      expect(read).toMatchObject({
        _tag: "read",
        text: expect.stringContaining("visible\tin-clear"),
      });
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(spawner, NodeFileSystem.layer))),
  );
});
