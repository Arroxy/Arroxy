// The sign-ins a person made in old Arroxy's Explore, in the cookie database
// it left behind: which cookies are there, for the import's question, and
// the cookies themselves, for Explore's session once the person said yes
// (ARCHITECTURE.md, Updates, "The import from old Arroxy waits for the
// user's answer"); and how Explore was set up there.  Every fact about how old Arroxy kept them is here.
//
// The database is read itself rather than opened as a session of Electron's:
// Electron lists a partitioned cookie as an ordinary one, and on Windows
// holds the database it opened locked until the app exits.  Old Arroxy
// never encrypted it: every release with Explore, 0.5.0 to 0.7.4, shipped
// with Electron's EnableCookieEncryption fuse off, so reading it asks for no
// key and no password.

import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { cookieDatabaseIn, readCookieDatabase } from "./cookieDatabase.ts";

/** A cookie old Arroxy's Explore kept, without its value. */
export interface OldCookieName {
  /** Its host as Chromium stores it: with a leading dot when it goes to subdomains too. */
  readonly domain: string;
  readonly name: string;
  /** Seconds since the epoch, which may have passed. */
  readonly expirationDate: number;
}

/** The cookie whole, as Electron's `cookies.set` and `cookies.get` name its parts. */
export interface OldCookie extends OldCookieName {
  readonly value: string;
  readonly hostOnly: boolean;
  readonly path: string;
  readonly secure: boolean;
  readonly httpOnly: boolean;
  readonly sameSite: "unspecified" | "no_restriction" | "lax" | "strict";
}

const databaseOf = (folder: string) =>
  cookieDatabaseIn(path.join(folder, "Partitions", "arroxy-explore"));

// Chromium counts microseconds from 1601, more than a JavaScript number
// holds exactly, so SQLite turns them into seconds from 1970.
const EXPIRES = "expires_utc / 1000000 - 11644473600";
// Leaves out a cookie Chromium kept for one top-level site (partitioned),
// which would otherwise go to every page of its host; one that ended with
// its session, which old Arroxy lost at each restart too; and one whose
// value isn't in the clear.
const USABLE = "top_frame_site_key = '' AND has_expires = 1 AND length(encrypted_value) = 0";
// Chromium's `samesite` column (net/cookies/cookie_constants.h).
const sameSites = { 0: "no_restriction", 1: "lax", 2: "strict" } as const;

/**
 * Which cookies old Arroxy's Explore left in `folder`, old Arroxy's data
 * folder, expired ones included; none when it kept none, and undefined when
 * that can't be told, as while old Arroxy runs on Windows.  Reads no value,
 * and reads the database where it lies, so no copy of the values is made
 * before the person said yes: `immutable` has SQLite take no lock and write
 * nothing beside it.
 */
export const oldExploreNames = (folder: string): ReadonlyArray<OldCookieName> | undefined => {
  const file = databaseOf(folder);
  if (file === undefined) return [];
  const url = pathToFileURL(file);
  url.searchParams.set("immutable", "1");
  try {
    const db = new DatabaseSync(url, { readOnly: true });
    try {
      return db
        .prepare(`SELECT host_key, name, ${EXPIRES} AS expires FROM cookies WHERE ${USABLE}`)
        .all()
        .map((r) => ({
          domain: String(r["host_key"]),
          name: String(r["name"]),
          expirationDate: Number(r["expires"]),
        }));
    } finally {
      db.close();
    }
  } catch {
    return undefined;
  }
};

/**
 * What `oldExploreCookies` read, or why it couldn't: `locked` while old
 * Arroxy runs on Windows, which ends when it quits; the rest stay so, as the
 * contract's `ImportFailed` names them.
 */
export type OldCookies =
  | { readonly _tag: "read"; readonly cookies: ReadonlyArray<OldCookie> }
  | { readonly _tag: "unreadable"; readonly reason: OldUnread };
export type OldUnread = "locked" | "permission" | "unparsable" | "io";

const reasonOf = (e: unknown): OldUnread => {
  const code = (e as { readonly code?: unknown } | undefined)?.code;
  return code === "EBUSY"
    ? "locked"
    : code === "EACCES" || code === "EPERM"
      ? "permission"
      : code === "ERR_SQLITE_ERROR"
        ? "unparsable"
        : "io";
};

/**
 * The cookies old Arroxy's Explore left in `folder` that haven't expired at
 * `now` (ms), none when it kept none, read from a copy in `scratch`
 * (`readCookieDatabase`).
 */
export const oldExploreCookies = (folder: string, scratch: string, now: number): OldCookies => {
  const file = databaseOf(folder);
  if (file === undefined) return { _tag: "read", cookies: [] };
  try {
    const cookies = readCookieDatabase(file, scratch, (db) =>
      db
        .prepare(
          `SELECT host_key, name, value, path, is_secure, is_httponly, samesite,
           ${EXPIRES} AS expires
         FROM cookies WHERE ${USABLE} AND (${EXPIRES}) * 1000 > ?`,
        )
        .all(now)
        .map((r) => {
          const domain = String(r["host_key"]);
          return {
            name: String(r["name"]),
            value: String(r["value"]),
            domain,
            hostOnly: !domain.startsWith("."),
            path: String(r["path"]),
            secure: r["is_secure"] === 1,
            httpOnly: r["is_httponly"] === 1,
            expirationDate: Number(r["expires"]),
            sameSite: sameSites[r["samesite"] as keyof typeof sameSites] ?? "unspecified",
          };
        }),
    );
    return { _tag: "read", cookies };
  } catch (e) {
    return { _tag: "unreadable", reason: reasonOf(e) };
  }
};

/** How a person had set up old Arroxy's Explore; what they never changed is absent. */
export interface OldExploreSettings {
  /** The ad blocker, which was off until turned on. */
  readonly adBlock?: true;
  /** The pages' size, as a factor. */
  readonly zoom?: number;
  /** The last page shown, a page the person visited: for Explore alone, never a log. */
  readonly lastPage?: string;
}

/**
 * Explore's settings in `folder`, old Arroxy's data folder; none where its
 * settings can't be read, which costs a person less than a failed import.
 */
export const oldExploreSettings = (folder: string): OldExploreSettings => {
  let common: { readonly [key: string]: unknown };
  try {
    common = JSON.parse(fs.readFileSync(path.join(folder, "settings.json"), "utf8"))?.common ?? {};
  } catch {
    return {};
  }
  const { exploreAdBlock: adBlock, exploreZoom: zoom, exploreLastUrl: lastPage } = common;
  return {
    ...(adBlock === true ? { adBlock } : {}),
    ...(typeof zoom === "number" && zoom > 0 ? { zoom } : {}),
    ...(typeof lastPage === "string" && webPage(lastPage) ? { lastPage } : {}),
  };
};

const webPage = (url: string) => /^https?:$/.test(URL.parse(url)?.protocol ?? "");
