// Which app the system opens magnet links and torrent files with, and making
// that Arroxy, which only the person asks for (Settings' Torrents, and one
// line on the Torrents page).  What an app may do differs by system:
// - Windows has the person choose in its Default apps page, and lists there
//   the apps that registered what they open.  So the first ask registers
//   Arroxy, in the user's own part of the registry, and opens that page; the
//   uninstaller takes it away again (package/installer.nsh).  Never the
//   packager's own file types, which take `.torrent` from the person's app at
//   each install.
// - macOS reads what an app opens from its bundle (package/config.ts), and
//   lets an app take links for itself.  For files Electron has no call, so
//   the person chooses in Finder.
// - Linux reads the user's choice from `mimeapps.list` (the MIME Applications
//   spec), written here, and starts the app by its app-menu entry.
// Node only, so tests run it with a system of their own.

import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import type { Opens, OpensKind } from "@arroxy/client/bridge";
import { type Install, loginUnsupported } from "@arroxy/os/installKind";
import { APP_ID, PRODUCT_NAME } from "./identity.ts";
import { menuEntryFile, readOrNone, takesLinks } from "./menuEntry.ts";
import { MAGNET, MIME } from "./torrentKinds.ts";

/** What the app gives it: the facts of this install, and the system's calls. */
export interface OpenerHost {
  readonly platform: NodeJS.Platform;
  readonly packaged: boolean;
  readonly ownDataFolder: boolean;
  readonly install: Install;
  readonly execPath: string;
  /** Linux's folders, and the desktops this session says it is (`XDG_CURRENT_DESKTOP`). */
  readonly configHome: string;
  readonly dataHome: string;
  readonly dataDirs: ReadonlyArray<string>;
  readonly desktops: string;
  /** Electron's own calls for a link's scheme, as macOS does them. */
  readonly scheme: {
    readonly is: (scheme: string) => boolean;
    readonly take: (scheme: string) => boolean;
    readonly leave: (scheme: string) => boolean;
  };
  /** Runs Windows' `reg` with these words: what it prints, or undefined where it fails. */
  readonly reg: (words: ReadonlyArray<string>) => Promise<string | undefined>;
  readonly open: (url: string) => Promise<void>;
}

// ---- Windows

/** The names Arroxy is registered under in HKEY_CURRENT_USER, which the uninstaller removes. */
export const REGISTERED = {
  apps: "Software\\RegisteredApplications",
  capabilities: "Software\\Arroxy\\Capabilities",
  magnet: "Software\\Classes\\Arroxy.Magnet",
  torrent: "Software\\Classes\\Arroxy.Torrent",
  // The kind itself, which other apps may share: without it Windows 11's page
  // lists no magnet links.  The name alone says nothing of who opens them.
  scheme: "Software\\Classes\\magnet",
} as const;
const progId = (kind: OpensKind) => path.win32.basename(REGISTERED[kind]);

/** Each value that registers the app at `exe`: its key, its name (none: the key's own) and what it holds. */
export const registration = (
  exe: string,
): ReadonlyArray<readonly [key: string, name: string | undefined, value: string]> => {
  // A link with a quote in it may bring words of its own.  After a `--` neither
  // Chromium nor Node reads a switch, and the app takes the one word right
  // after it (`wordsOf`).  Without it Electron's check of such a start misses
  // switches, which Chromium has put before the link by then.
  const command = `"${exe}" -- "%1"`;
  const { apps, capabilities, magnet, torrent, scheme } = REGISTERED;
  return [
    [scheme, "URL Protocol", ""],
    [magnet, undefined, "Magnet link"],
    [magnet, "URL Protocol", ""],
    [`${magnet}\\DefaultIcon`, undefined, `"${exe}",0`],
    [`${magnet}\\shell\\open\\command`, undefined, command],
    [torrent, undefined, "Torrent"],
    [`${torrent}\\DefaultIcon`, undefined, `"${exe}",0`],
    [`${torrent}\\shell\\open\\command`, undefined, command],
    [capabilities, "ApplicationName", PRODUCT_NAME],
    [capabilities, "ApplicationDescription", PRODUCT_NAME],
    [`${capabilities}\\URLAssociations`, MAGNET, progId("magnet")],
    [`${capabilities}\\FileAssociations`, ".torrent", progId("torrent")],
    // Last, as Windows lists the app by it.
    [apps, PRODUCT_NAME, capabilities],
  ];
};

// Where Windows keeps the person's choice; newer ones keep it in the first.
const CHOSEN = {
  magnet: `HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\${MAGNET}`,
  torrent: "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.torrent",
} as const;
const chosenOnWindows = async (reg: OpenerHost["reg"], kind: OpensKind) => {
  for (const key of ["UserChoiceLatest\\ProgId", "UserChoice"]) {
    const said = await reg(["query", `${CHOSEN[kind]}\\${key}`, "/v", "ProgId"]);
    const id = /\bProgId\s+REG_SZ\s+(\S.*?)\s*$/m.exec(said ?? "")?.[1];
    if (id !== undefined) return id;
  }
  return undefined;
};

/** Windows' own `reg`, by its full path, so no folder on the PATH stands in for it. */
export const windowsReg =
  (systemRoot = "C:\\Windows"): OpenerHost["reg"] =>
  (words) =>
    new Promise((resolve) =>
      execFile(
        path.win32.join(systemRoot, "System32", "reg.exe"),
        [...words],
        { timeout: 5000, windowsHide: true },
        (e, out) => resolve(e === null ? out : undefined),
      ),
    );

// ---- Linux

const ENTRY = `${APP_ID}.desktop`;
const DEFAULTS = "Default Applications";
// As desktops do with a choice: what an app may open, and what opens it.
const CHOICES = [DEFAULTS, "Added Associations"];
// The apps a line `type=app;app;` of a list names, or none where it is no line of `type`.
const appsOf = (line: string, type: string) =>
  line.includes("=") && line.slice(0, line.indexOf("=")).trim() === type
    ? line
        .slice(line.indexOf("=") + 1)
        .split(";")
        .map((a) => a.trim())
        .filter((a) => a !== "")
    : undefined;
const groupOf = (line: string) => /^\[(.*)\]\s*$/.exec(line)?.[1];

/** The apps a `mimeapps.list` opens `type` with, the first there is; undefined where it says none. */
export const defaultsIn = (text: string, type: string): ReadonlyArray<string> | undefined => {
  let group: string | undefined;
  let said: ReadonlyArray<string> | undefined;
  for (const line of text.split("\n")) {
    group = groupOf(line) ?? group;
    // Of a line that stands twice, the last one counts.
    if (group === DEFAULTS) said = appsOf(line, type) ?? said;
  }
  return said;
};

/** That list with Arroxy before the others for `type`, or `on` false, without it; all else is as it was. */
export const withArroxy = (
  text: string,
  type: string,
  on: boolean,
  choices: ReadonlyArray<string> = CHOICES,
): string => {
  const lines: Array<string> = [];
  let group: string | undefined;
  const has = new Set<string>();
  for (const line of text.split("\n")) {
    group = groupOf(line) ?? group;
    const apps = choices.includes(group ?? "") ? appsOf(line, type) : undefined;
    if (apps === undefined || (!on && !apps.includes(ENTRY))) {
      lines.push(line);
      continue;
    }
    has.add(group!);
    const now = [...(on ? [ENTRY] : []), ...apps.filter((a) => a !== ENTRY)];
    if (now.length > 0) lines.push(`${type}=${now.join(";")};${line.endsWith("\r") ? "\r" : ""}`);
  }
  if (!on) return lines.join("\n");
  for (const g of choices.filter((c) => !has.has(c))) {
    const at = lines.findIndex((l) => groupOf(l) === g);
    if (at >= 0) lines.splice(at + 1, 0, `${type}=${ENTRY};`);
    else {
      if (lines.at(-1) === "") lines.pop();
      lines.push(`[${g}]`, `${type}=${ENTRY};`, "");
    }
  }
  return lines.join("\n");
};

// A list's text, each byte as one character, so what isn't UTF-8 is written
// back as it was; none where there is no file.  Any other failure is one: a
// list that can't be read must not be written anew.
const listText = (file: string): string => {
  try {
    return fs.readFileSync(file, "latin1");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw e;
  }
};
// Writes a list whole or not at all, into the file itself where the name is a
// link to it, which keeps who may read it.
const writeList = (file: string, text: string) => {
  let at: string;
  try {
    at = fs.realpathSync(file);
  } catch {
    // None yet, or a link to none yet.
    fs.mkdirSync(path.dirname(file), { recursive: true });
    return fs.writeFileSync(file, text, "latin1");
  }
  const tmp = `${at}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, text, "latin1");
    fs.chmodSync(tmp, fs.statSync(at).mode);
    fs.renameSync(tmp, at);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
};

// The list that decides for `type`: a desktop's own comes before the one for all.
const listFor = (h: OpenerHost, type: string) => {
  const files = [
    ...h.desktops
      .split(":")
      .filter((d) => /^[\w-]+$/.test(d))
      .map((d) => `${d.toLowerCase()}-mimeapps.list`),
    "mimeapps.list",
  ].map((f) => path.join(h.configHome, f));
  const file = files.find((f) => defaultsIn(listText(f), type)) ?? files.at(-1)!;
  // A desktop's own list may name only what opens a kind.
  const choices = file === files.at(-1) ? CHOICES : [DEFAULTS];
  return { file, text: listText(file), choices };
};

// ----

/** Who opens each kind on this computer, and making that Arroxy. */
export const opener = (h: OpenerHost) => {
  const state = async (kind: OpensKind): Promise<Opens> => {
    const reason = loginUnsupported(h);
    // A Flatpak names what it opens, and only the desktop's settings choose it.
    if (reason === "sandboxed") return { _tag: "by_hand", where: "desktop" };
    if (reason !== undefined) return { _tag: "unsupported", reason };
    if (h.platform === "win32")
      // Another package leaves nothing on the computer that could take it away.
      return h.install.kind === "installer"
        ? { _tag: "choose", on: (await chosenOnWindows(h.reg, kind)) === progId(kind) }
        : { _tag: "unsupported", reason: "portable" };
    if (h.platform === "darwin")
      return kind === "magnet"
        ? { _tag: "switch", on: h.scheme.is(MAGNET), back: false }
        : { _tag: "by_hand", where: "finder" };
    // A desktop starts an app by its entry, which must hand over the link.
    const entry = [h.dataHome, ...h.dataDirs]
      .map((d) => readOrNone(menuEntryFile(d)))
      .find((t) => t !== undefined);
    if (entry === undefined || !takesLinks(entry))
      return { _tag: "unsupported", reason: "no_entry" };
    try {
      const on = defaultsIn(listFor(h, MIME[kind]).text, MIME[kind])?.[0] === ENTRY;
      return { _tag: "switch", on, back: true };
    } catch {
      return { _tag: "unsupported", reason: "no_list" };
    }
  };
  return {
    state: async () => ({ magnet: await state("magnet"), torrent: await state("torrent") }),
    /** Turns a `switch` on or off. */
    set: async (kind: OpensKind, on: boolean): Promise<Opens> => {
      const now = await state(kind);
      if (now._tag !== "switch") throw new Error(`Arroxy can't change what opens a ${kind} here`);
      if (now.on === on) return now;
      if (h.platform === "darwin") (on ? h.scheme.take : h.scheme.leave)(MAGNET);
      else {
        const { file, text, choices } = listFor(h, MIME[kind]);
        writeList(file, withArroxy(text, MIME[kind], on, choices));
      }
      return state(kind);
    },
    /** Registers Arroxy with Windows and opens its page there, where the person chooses. */
    choose: async (): Promise<void> => {
      if ((await state("magnet"))._tag !== "choose")
        throw new Error("This system has no page where an app is chosen");
      for (const [key, name, value] of registration(h.execPath)) {
        const as = name === undefined ? ["/ve"] : ["/v", name];
        const done = await h.reg(["add", `HKCU\\${key}`, ...as, "/t", "REG_SZ", "/d", value, "/f"]);
        if (done === undefined) throw new Error(`Windows didn't take ${key}`);
      }
      await h.open(`ms-settings:defaultapps?registeredAppUser=${PRODUCT_NAME}`);
    },
  };
};
