// What the Flatpak's sandbox lets a browser read reach.  The
// Flatpak ships with no access to browsers' folders or the keyring, so
// yt-dlp inside it finds no browser until the user shares the browser's
// folder, and for a Chrome-family browser the keyring, with Arroxy.  What
// the sandbox shares is `/.flatpak-info`, which Flatpak writes at its start
// with the effective permissions, the user's overrides included
// (flatpak-metadata(5)); an override takes effect at the app's next start.
// Which folders and keyring a read needs is the engine's to say
// (`ReadNeeds`); this module knows only what the sandbox shares and how
// `flatpak override` shares more.

import * as fs from "node:fs";
import * as path from "node:path";
import { FLATPAK_ID } from "./installKind.ts";

/**
 * The Flatpak as a browser read needs it: `info`, the text of its
 * `/.flatpak-info`; `home`, the user's home, which Flatpak keeps inside the
 * sandbox; `configHome`, the host's XDG config folder, where a browser
 * keeps its profiles, which the sandbox's own XDG_CONFIG_HOME, the app's
 * folder under `~/.var/app`, hides.
 */
export interface Flatpak {
  readonly info: string;
  readonly home: string;
  readonly configHome: string;
}

/**
 * The Flatpak whose `/.flatpak-info` reads `info`, for a daemon whose
 * environment is `env` and home `home` (environment.ts): Flatpak gives the
 * host's XDG_CONFIG_HOME as HOST_XDG_CONFIG_HOME only when the host set
 * one, else it is `~/.config` (docs.flatpak.org, "Requirements &
 * Conventions").
 */
export const flatpakOf = (info: string, env: NodeJS.ProcessEnv, home: string): Flatpak => {
  const host = env["HOST_XDG_CONFIG_HOME"];
  return {
    info,
    home,
    configHome: host === undefined || host === "" ? path.posix.join(home, ".config") : host,
  };
};

/** This process's Flatpak, undefined where `/.flatpak-info` can't be read, as outside one. */
export const thisFlatpak = (env: NodeJS.ProcessEnv, home: string): Flatpak | undefined => {
  try {
    return flatpakOf(fs.readFileSync("/.flatpak-info", "utf8"), env, home);
  } catch {
    return undefined;
  }
};

/**
 * What a read needs shared, as the engine that reads says it: the folders
 * it looks in, any of which may hold the profile, so the sandbox must share
 * them all, each under the home, the config folder or `root` (an absolute
 * path), and whether it needs the keyring (talking to
 * `org.freedesktop.secrets`).
 */
export interface ReadNeeds {
  readonly folders: ReadonlyArray<{
    readonly under: "home" | "config" | "root";
    readonly path: string;
  }>;
  readonly keyring: boolean;
}

/**
 * What the sandbox must share for a read that it doesn't yet: `files`,
 * every folder of the read's, read-only, in `--filesystem`'s syntax, as
 * Flatseal's Other files takes them, since from inside the sandbox none
 * can be seen to hold the profile; `keyring`, whether the keyring is
 * missing, which unlocks every secret the user's apps saved in it;
 * `command`, the
 * `flatpak override` that shares the folders, and the keyring where it is
 * missing.  Any home-relative path is a `--filesystem` (flatpak-override(1)),
 * another app's `~/.var/app` folder, a Flatpak Firefox's, included; the
 * gate's run of the package in a real Flatpak, on a test VM, is what shows
 * such a folder can be shared.
 */
export interface BrowserShare {
  readonly files: ReadonlyArray<string>;
  readonly keyring: boolean;
  readonly command: string;
}

const KEYRING = "org.freedesktop.secrets";

/**
 * What `needs` lacks of what the Flatpak `f` shares, for a read that
 * failed or left cookies undecrypted; undefined when it shares it all, or
 * when no share would help.
 * `notFound`: yt-dlp found no cookies database where it looked, so every
 * folder must be shared, not just one: a read with one shared may have its
 * profile in another, as a Flatpak Firefox's is when the whole home is
 * shared, which never reaches `~/.var/app`; with every one shared, no
 * share helps it.  Any other failure is not one a folder share helps, and
 * only the keyring can be missing.  `files`
 * names the read's folders either way, which the keyring's words list
 * beside it; sharing a folder again changes nothing.
 */
export const missingShare = (
  f: Flatpak,
  needs: ReadNeeds,
  notFound: boolean,
): BrowserShare | undefined => {
  const shared = sharedOf(f.info);
  // Flatpak mounts an empty folder over `~/.var/app`, where each app's
  // own data is, unless that folder or one in it is shared itself
  // (flatpak-context.c), so a share of the home, the host or `~/.var`
  // doesn't reach another app's folder there.
  const apps = path.posix.join(f.home, ".var", "app");
  const foldersMissing =
    notFound &&
    !needs.folders.every((n) => {
      const want = folderOf(n, f);
      const inApps = within(want, apps);
      return shared.files.some((s) => {
        const has = resolve(s, f);
        return has !== undefined && within(want, has) && (!inApps || within(has, apps));
      });
    });
  // yt-dlp looks for the database before it asks for a key, so a read that
  // found none with every folder shared isn't one the keyring helps.
  const keyring = needs.keyring && !shared.keyring && (!notFound || foldersMissing);
  if (!foldersMissing && !keyring) return undefined;
  const files = needs.folders.map((n) => `${entryOf(n)}:ro`);
  return {
    files,
    keyring,
    command: [
      "flatpak override --user",
      ...files.map((n) => sh(`--filesystem=${n}`)),
      ...(keyring ? [`--talk-name=${KEYRING}`] : []),
      FLATPAK_ID,
    ].join(" "),
  };
};

/**
 * How a person shares a folder with the Flatpak to write in: `share`, as
 * Flatseal's Other files takes it, and `command`, the `flatpak override`
 * that does the same.  Either holds from the app's next start.
 */
export interface FolderShare {
  readonly share: string;
  readonly command: string;
}

// What Flatpak never shares (flatpak-exports.c, `dont_export_in`, and the
// folders merged into /usr), then what no share makes a place to keep a
// file: the computer's own /tmp, and the runtime folder, where a folder
// picked in the system's picker shows under a name that ends with its access.
const unshareable =
  "/.flatpak-info /app /dev /etc /proc /run/flatpak /run/host /usr /bin /lib /lib32 /lib64 /sbin /tmp /run/user".split(
    " ",
  );

/**
 * How `folder`, an absolute path the sandbox doesn't share, is shared with
 * it, for a user whose home is `home`; undefined where no share helps, and
 * for a name with `\`, `:` or `;`: Flatseal writes what it is given into
 * Flatpak's key file as it is, where one of those shares another folder or
 * keeps the app from starting.  With `:create`, as Flatpak passes over a
 * folder that isn't there yet.
 */
export const folderShare = (folder: string, home: string): FolderShare | undefined => {
  const at = path.posix.normalize(folder).replace(/(?<=.)\/$/, "");
  const inHome = within(at, home);
  if (/[\\:;]/.test(at)) return undefined;
  if (!inHome && (at === "/" || at === "/run" || unshareable.some((r) => within(at, r))))
    return undefined;
  const rel = path.posix.relative(home, at);
  const share = rel === "" ? "home" : `${inHome ? `~/${rel}` : at}:create`;
  return {
    share,
    command: `flatpak override --user ${sh(`--filesystem=${share}`)} ${FLATPAK_ID}`,
  };
};

/**
 * How a person shares all of `folders`, absolute paths, with the Flatpak `f`
 * to write in: each as `folderShare` says it, and one command for them all.
 * `none_needed` once the sandbox may write in every one; undefined where no
 * share helps.
 */
export const writeShare = (
  f: Flatpak,
  folders: ReadonlyArray<string>,
):
  | { readonly files: ReadonlyArray<string>; readonly command: string }
  | "none_needed"
  | undefined => {
  const grants = list(groupsOf(f.info).get("Context")?.get("filesystems")).filter(
    (g) => !g.endsWith(":ro"),
  );
  const writable = grants.flatMap((g) => resolve(g.replace(/:(rw|create)$/, ""), f) ?? []);
  if (folders.every((at) => writable.some((w) => within(at, w)))) return "none_needed";
  const files: Array<string> = [];
  for (const at of folders) {
    const share = folderShare(at, f.home)?.share;
    if (share === undefined) return undefined;
    files.push(share);
  }
  return {
    files,
    command: [
      "flatpak override --user",
      ...files.map((n) => sh(`--filesystem=${n}`)),
      FLATPAK_ID,
    ].join(" "),
  };
};

// An argument as POSIX sh reads it back: quoted when it holds anything
// beyond a plain path's characters, such as a profile folder's space.
// Flatpak expands a leading `~/` itself, so a quoted one still works.
const sh = (arg: string) =>
  /^[A-Za-z0-9_./~:+=-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", "'\\''")}'`;
const folderOf = (n: ReadNeeds["folders"][number], f: Flatpak) =>
  path.posix.join(n.under === "home" ? f.home : n.under === "config" ? f.configHome : "/", n.path);
const entryOf = (n: ReadNeeds["folders"][number]) =>
  n.under === "home"
    ? n.path === ""
      ? "~"
      : `~/${n.path}`
    : n.under === "config"
      ? `xdg-config/${n.path}`
      : n.path;

// The sandbox's `[Context] filesystems` without their `:ro`, `:rw` or
// `:create`, leaving out those it denies (`!`), and whether it may talk to
// the keyring: the whole session bus (`sockets=session-bus`), or a talk or
// own policy on its name or a prefix of it (`org.freedesktop.*`).
const groupsOf = (info: string) => {
  const groups = new Map<string, Map<string, string>>();
  let group: Map<string, string> | undefined;
  for (const raw of info.split("\n")) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const head = /^\[(.+)\]$/.exec(line);
    if (head !== null) {
      group = new Map();
      groups.set(head[1]!, group);
      continue;
    }
    const eq = line.indexOf("=");
    if (group !== undefined && eq > 0)
      group.set(line.slice(0, eq).trim(), line.slice(eq + 1).trim());
  }
  return groups;
};
const list = (v: string | undefined) =>
  (v ?? "").split(";").filter((s) => s !== "" && !s.startsWith("!"));
const sharedOf = (info: string) => {
  const groups = groupsOf(info);
  const context = groups.get("Context");
  const files = list(context?.get("filesystems")).map((s) => s.replace(/:(ro|rw|create)$/, ""));
  const bus = [...(groups.get("Session Bus Policy") ?? new Map<string, string>())];
  const keyring =
    list(context?.get("sockets")).includes("session-bus") ||
    bus.some(
      ([name, policy]) =>
        (policy === "talk" || policy === "own") &&
        (name === KEYRING || (name.endsWith(".*") && KEYRING.startsWith(name.slice(0, -1)))),
    );
  return { files, keyring };
};

/**
 * The usual folders (`xdg-download`, `xdg-videos`…, by the place's name) the
 * sandbox can write, as its `[Context] filesystems` say: a grant read-only
 * (`:ro`) or denied (`!`) is no place to write, and `host` or `home` grants
 * them all.  Those the app's manifest grants are what a Flatpak offers,
 * read here at run time, so a manifest change follows with no second list.
 */
export const writableXdgPlaces = (info: string): ReadonlySet<string> => {
  const grants = list(groupsOf(info).get("Context")?.get("filesystems")).filter(
    (g) => !g.endsWith(":ro"),
  );
  const plain = grants.map((g) => g.replace(/:(rw|create)$/, ""));
  if (plain.includes("host") || plain.includes("home") || plain.includes("~"))
    return new Set(["downloads", "music", "videos", "pictures", "documents", "desktop"]);
  const xdg = new Map([
    ["xdg-download", "downloads"],
    ["xdg-music", "music"],
    ["xdg-videos", "videos"],
    ["xdg-pictures", "pictures"],
    ["xdg-documents", "documents"],
    ["xdg-desktop", "desktop"],
  ]);
  return new Set(plain.flatMap((g) => xdg.get(g) ?? []));
};

// A filesystem entry's folder on the host, or undefined for one that
// shares no folder of the home's, such as `xdg-download` or `host-os`:
// `host` and `home` share the whole home, `xdg-config` the config folder,
// `~/…` and `home/…` a folder under the home.
const resolve = (entry: string, f: Flatpak): string | undefined => {
  const p = path.posix;
  if (entry === "host") return "/";
  if (entry === "home" || entry === "~") return f.home;
  if (entry.startsWith("~/")) return p.join(f.home, entry.slice(2));
  if (entry.startsWith("home/")) return p.join(f.home, entry.slice(5));
  if (entry === "xdg-config") return f.configHome;
  if (entry.startsWith("xdg-config/")) return p.join(f.configHome, entry.slice(11));
  if (entry.startsWith("/")) return p.normalize(entry);
  return undefined;
};
const within = (folder: string, shared: string) => {
  const rel = path.posix.relative(shared, folder);
  return rel === "" || (!rel.startsWith("..") && !path.posix.isAbsolute(rel));
};
