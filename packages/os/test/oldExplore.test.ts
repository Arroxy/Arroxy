// The sign-ins of old Arroxy's Explore, read from the folder it left behind.
// Every cookie is invented (oldStore.ts).

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { oldExploreCookies, oldExploreNames, oldExploreSettings } from "../src/oldExplore.ts";
import { oldStore, type Row } from "./oldStore.ts";

const now = Date.parse("2026-12-22T12:00:00Z");
const day = 86_400;
const seconds = now / 1000;

let root: string;
let folder: string;
let scratch: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-old-explore-test-"));
  folder = path.join(root, "arroxy");
  scratch = path.join(root, "copy");
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const taken = () => {
  const r = oldExploreCookies(folder, scratch, now);
  if (r._tag !== "read") throw new Error(`the store couldn't be read: ${r.reason}`);
  return r.cookies;
};

const store = (at: "Cookies" | "Network/Cookies", rows: ReadonlyArray<Row>) =>
  oldStore(folder, rows, at);

describe("old Arroxy's Explore sign-ins", () => {
  it.each(["Cookies", "Network/Cookies"] as const)(
    "come from its store at %s, each cookie with all a browser needs to send it as before, the store left as it was and no copy left behind",
    (at) => {
      const file = store(at, [
        {
          host: ".site.test",
          name: "session",
          value: "invented",
          expires: seconds + day,
          secure: true,
          httpOnly: true,
          sameSite: 1,
        },
        { host: "www.site.test", name: "seen", value: "yes", expires: seconds + day },
      ]);
      const hash = () => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
      const before = [hash(), fs.readdirSync(path.dirname(file))];
      expect(taken()).toEqual([
        {
          name: "session",
          value: "invented",
          domain: ".site.test",
          hostOnly: false,
          path: "/",
          secure: true,
          httpOnly: true,
          expirationDate: seconds + day,
          sameSite: "lax",
        },
        {
          name: "seen",
          value: "yes",
          domain: "www.site.test",
          hostOnly: true,
          path: "/",
          secure: false,
          httpOnly: false,
          expirationDate: seconds + day,
          sameSite: "unspecified",
        },
      ]);
      expect(oldExploreNames(folder)).toEqual([
        { domain: ".site.test", name: "session", expirationDate: seconds + day },
        { domain: "www.site.test", name: "seen", expirationDate: seconds + day },
      ]);
      expect([hash(), fs.readdirSync(path.dirname(file))]).toEqual(before);
      expect(fs.readdirSync(root)).toEqual(["arroxy"]);
    },
  );

  // What a reader that takes SQLite's locks would leave beside such a file.
  it("are named without a file made beside the store, even one its last writer kept a log for", () => {
    const file = store("Cookies", [{ host: ".site.test", name: "a", expires: seconds + day }]);
    const db = new DatabaseSync(file);
    db.exec("PRAGMA journal_mode = WAL");
    db.close();
    const seen: Array<string> = [];
    const watched = fs.readdirSync(path.dirname(file));
    fs.chmodSync(path.dirname(file), 0o500);
    try {
      seen.push(...(oldExploreNames(folder) ?? []).map((c) => c.name));
    } finally {
      fs.chmodSync(path.dirname(file), 0o700);
    }
    expect(seen).toEqual(["a"]);
    expect(fs.readdirSync(path.dirname(file))).toEqual(watched);
  });

  it("leave out a cookie that expired, ended with its session, was one top-level site's or isn't in the clear", () => {
    const live = { host: ".site.test", value: "invented", expires: seconds + day };
    store("Cookies", [
      { ...live, name: "kept" },
      { ...live, name: "expired", expires: seconds - 1 },
      { host: ".site.test", name: "ended", value: "invented" },
      { ...live, name: "partitioned", topSite: "https://other.test" },
      { ...live, name: "encrypted", value: "", encrypted: "v10sealed" },
    ]);
    expect(taken().map((c) => c.name)).toEqual(["kept"]);
    // Named with the expired one, whose site then needs signing in again.
    expect(oldExploreNames(folder)?.map((c) => c.name)).toEqual(["kept", "expired"]);
  });

  it("are none where it kept no store, and can't be told where the store is damaged", () => {
    expect(oldExploreNames(folder)).toEqual([]);
    expect(taken()).toEqual([]);
    const file = store("Cookies", []);
    fs.writeFileSync(file, "not a database");
    expect(oldExploreCookies(folder, scratch, now)).toEqual({
      _tag: "unreadable",
      reason: "unparsable",
    });
    expect(oldExploreNames(folder)).toBeUndefined();
    expect(fs.readdirSync(root)).toEqual(["arroxy"]);
  });
});

describe("how old Arroxy's Explore was set up", () => {
  const settings = (common: object) => {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "settings.json"), JSON.stringify({ common }));
    return oldExploreSettings(folder);
  };

  it("is its ad blocker where it was on, its zoom and its last page, a web page alone", () => {
    // Hand-written with 0.7.4's keys.
    expect(
      settings({
        exploreAdBlock: true,
        exploreZoom: 1.25,
        exploreLastUrl: "https://www.youtube.com/feed/library",
      }),
    ).toEqual({ adBlock: true, zoom: 1.25, lastPage: "https://www.youtube.com/feed/library" });
    expect(
      settings({ exploreAdBlock: false, exploreZoom: "big", exploreLastUrl: "file:///etc/hosts" }),
    ).toEqual({});
  });

  it("is nothing where its settings are missing or damaged", () => {
    expect(oldExploreSettings(folder)).toEqual({});
    settings({});
    for (const text of ["not json", "null", "[]"]) {
      fs.writeFileSync(path.join(folder, "settings.json"), text);
      expect(oldExploreSettings(folder), text).toEqual({});
    }
  });
});
