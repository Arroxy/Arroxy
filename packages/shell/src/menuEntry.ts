// An AppImage's app-menu entry: the core's `app_menu_entry` setting, which
// the app applies at each start and on each change while it runs as an
// AppImage (ARCHITECTURE.md, Daemon, "An AppImage adds its own app-menu
// entry").  A package or an installer brings its own entry; a bare
// AppImage has none, so the desktop lists no Arroxy and heads its
// notifications with the raw `desktop-entry` hint (the app's `APP_ID`) and
// a generic icon.  Node only, so tests run it with folders of their own.

import * as fs from "node:fs";
import * as path from "node:path";
import { APP_ID, PRODUCT_NAME } from "./identity.ts";
import { execWord } from "./loginItem.ts";

/** Where the entry goes and what it is made from. */
export interface MenuEntryPlaces {
  // The user's XDG data folder (`dataHome`), where the entry and its icon go.
  readonly dataHome: string;
  // The system's XDG data folders, whose `applications` another
  // integration's entry for the AppImage may be in.
  readonly dataDirs: ReadonlyArray<string>;
  // The app's icon, a 512 × 512 PNG.
  readonly icon: string;
}

// The entry's file in `dataHome`: `<APP_ID>.desktop`, the name the
// notifications' hint gives.
export const menuEntryFile = (dataHome: string) =>
  path.join(dataHome, "applications", `${APP_ID}.desktop`);

// The icon's file in `dataHome`, in the hicolor theme's folder for its size.
const menuIconFile = (dataHome: string) =>
  path.join(dataHome, "icons", "hicolor", "512x512", "apps", `${APP_ID}.png`);

// The line that marks an entry as the app's own.
const MARK = "X-Arroxy-Written=true";

/** The XDG data folder: `XDG_DATA_HOME` when absolute, else `~/.local/share`. */
export const dataHome = (env: NodeJS.ProcessEnv, home: string) => {
  const xdg = env["XDG_DATA_HOME"];
  return xdg !== undefined && path.isAbsolute(xdg) ? xdg : path.join(home, ".local", "share");
};

/**
 * The system's XDG data folders: `XDG_DATA_DIRS`' absolute ones, else the
 * spec's default, without those an AppImage's own runtime adds of what it
 * carries (`APPDIR`).
 */
export const dataDirs = (env: NodeJS.ProcessEnv): ReadonlyArray<string> => {
  const carried = env["APPDIR"];
  const dirs = (env["XDG_DATA_DIRS"] ?? "")
    .split(":")
    .filter((d) => path.isAbsolute(d) && (!carried || path.relative(carried, d).startsWith("..")));
  return dirs.length > 0 ? dirs : ["/usr/local/share", "/usr/share"];
};

const writeAtomic = (file: string, data: string | Buffer) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
};

export const readOrNone = (file: string) => {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
};

// A path with its links followed, as the AppImage's own runtime gives it.
const real = (file: string) => {
  try {
    return fs.realpathSync(file);
  } catch {
    return file;
  }
};

// A desktop entry's string value, its escapes undone (the spec's
// "Possible value types").
const stringValue = (v: string) =>
  v.replace(/\\(.)/g, (_, c: string) =>
    c === "s" ? " " : c === "n" ? "\n" : c === "t" ? "\t" : c === "r" ? "\r" : c,
  );

// The program an Exec line runs: its first word, unquoted as the spec's
// "The Exec key" quotes it.
const program = (exec: string) => {
  const v = stringValue(exec).trimStart();
  if (!v.startsWith('"')) return v.split(/\s/)[0] ?? "";
  let out = "";
  for (let i = 1; i < v.length; i++) {
    const c = v[i]!;
    if (c === '"') return out;
    out += c === "\\" && i + 1 < v.length ? v[++i]! : c;
  }
  return out;
};

// A desktop entry's main group, by key.
const keysOf = (text: string): { readonly [key: string]: string | undefined } => {
  const keys: { [key: string]: string } = {};
  let main = false;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("[")) main = line.trim() === "[Desktop Entry]";
    const m = main ? /^([\w-]+)\s*=\s*(.*)$/.exec(line) : null;
    if (m !== null) keys[m[1]!] ??= m[2]!.trim();
  }
  return keys;
};

// Whether a desktop entry starts `appImage`, by its Exec or TryExec, as
// AppImageLauncher's `appimagekit_*.desktop` and Gear Lever's do.
const startsAppImage = (text: string, appImage: string) => {
  const { Exec, TryExec } = keysOf(text);
  return [Exec && program(Exec), TryExec && stringValue(TryExec)].some(
    (file) => file !== undefined && file !== "" && real(file) === real(appImage),
  );
};

// Its Exec line, in its main group, which comes first.
const EXEC = /^(\[Desktop Entry\][^\n]*\n(?:(?!\[)[^\n]*\n)*?Exec[ \t]*=)([^\r\n]*)/m;
/** Whether a desktop entry hands its program the links and files it is opened with. */
export const takesLinks = (text: string) =>
  /%[uUfF]/.test((EXEC.exec(text)?.[2] ?? "").replaceAll("%%", ""));
// Quoted only where it must be: xdg-utils 1.1.3 looks for a quoted program
// with its quotes, finds none and passes over the app the person chose.  A path that needs
// them is found by GLib's desktops alone.
const PLAIN = /^[\w/.+:@,-]+$/;
const programWord = (file: string) => (PLAIN.test(file) ? file : oneLine(execWord(file)));
// One that an earlier version wrote without that, with it.
const withLinks = (text: string) =>
  text.replace(EXEC, (_, before: string, run: string) => {
    const bare = run
      .trimEnd()
      .replace(/^"([^"]*)"$/, (all, file: string) => (PLAIN.test(file) ? file : all));
    return `${before}${bare} %U`;
  });

const isMarked = (text: string) => text.split(/\r?\n/).some((l) => l.trim() === MARK);

// Whether an entry is the one Arroxy's install script writes
// (scripts/install.sh), or wrote as `OLD_SCRIPT_ENTRY`.
const isScripts = (text: string, dataHome: string) =>
  keysOf(text)["Icon"] === "arroxy" &&
  startsAppImage(text, path.join(dataHome, "arroxy", "Arroxy.AppImage"));

// The install script's entry before it took the app's id for its name,
// which an update in place leaves behind.
const OLD_SCRIPT_ENTRY = "arroxy.desktop";

// Whether the entry at the app's path is Arroxy's to change.
const isOurs = (text: string, dataHome: string) => isMarked(text) || isScripts(text, dataHome);

// Whether an entry another integration added to the user's data folder or
// the system's starts `appImage`.  Only each folder's own files: the
// integrations that add an AppImage to the menu write there.
const otherEntry = (places: MenuEntryPlaces, appImage: string) =>
  [places.dataHome, ...places.dataDirs].some((dir) => {
    const apps = path.join(dir, "applications");
    let names: ReadonlyArray<string>;
    try {
      names = fs.readdirSync(apps);
    } catch {
      return false;
    }
    return names.some((n) => {
      if (!n.endsWith(".desktop") || n === `${APP_ID}.desktop`) return false;
      const text = readOrNone(path.join(apps, n));
      return text !== undefined && startsAppImage(text, appImage);
    });
  });

// A desktop entry's string value of `v`, which may be one already escaped
// for its backslashes (`execWord`): the spec's escapes of the characters
// that would end its line.
const oneLine = (v: string) => v.replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t");

// The entry for `appImage`, as electron-builder writes a Linux package's
// (its name, `Terminal`, `StartupWMClass` and category: config.ts), with
// the field code that hands over a link or a file, but without naming any it
// opens: an app that does may be given them with no one having chosen it, and
// the person's choice, in `mimeapps.list` (opener.ts), needs no such line.
// `TryExec` names the AppImage, so a desktop hides the entry
// once the file is gone.  `hidden`: another integration lists the AppImage
// already, so this one only names the app's notifications and gives their
// icon, and leaves out what would have a desktop or Gear Lever take it for
// the app's own window or a second copy.  GNOME takes no entry whose
// program's path holds a `%`, however it is written.
const menuEntryText = (appImage: string, hidden: boolean) =>
  [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${PRODUCT_NAME}`,
    `Exec=${programWord(appImage)} %U`,
    ...(hidden ? [] : [`TryExec=${oneLine(appImage.replace(/\\/g, "\\\\"))}`]),
    "Terminal=false",
    `Icon=${APP_ID}`,
    ...(hidden ? [] : [`StartupWMClass=${APP_ID}`]),
    "Categories=Network;",
    ...(hidden ? ["NoDisplay=true"] : []),
    MARK,
    "",
  ].join("\n");

/**
 * Applies the setting: `on`, `appImage`, the AppImage this run is, has an
 * entry and its icon written for it; off takes both away.  Either way the
 * install script's older entry for it goes, which would list Arroxy twice
 * or after the switch is off.  An entry of
 * Arroxy's that starts this AppImage already stays as it is, so what a
 * person changed in it holds until the AppImage moves or an update renames
 * it, but for one that must hide or show since another integration came or
 * went.  Someone else's file at the entry's path is left alone, and a
 * system-wide entry under the app's name does this one's work, which would
 * replace it for the user, so there is none beside it.  No
 * `update-desktop-database`: its cache holds only an entry's `MimeType`,
 * which this one has none of, and desktops watch the folder for the entry
 * itself.
 */
export const applyMenuEntry = (given: MenuEntryPlaces, appImage: string, on: boolean) => {
  // Some people list their own data folder among the system's.
  const places = {
    ...given,
    dataDirs: given.dataDirs.filter((d) => real(d) !== real(given.dataHome)),
  };
  const old = path.join(places.dataHome, "applications", OLD_SCRIPT_ENTRY);
  const oldText = readOrNone(old);
  if (
    oldText !== undefined &&
    isScripts(oldText, places.dataHome) &&
    startsAppImage(oldText, appImage)
  )
    fs.rmSync(old, { force: true });
  const entry = menuEntryFile(places.dataHome);
  const icon = menuIconFile(places.dataHome);
  const now = readOrNone(entry);
  const theirs = now !== undefined && !isOurs(now, places.dataHome);
  if (!on || places.dataDirs.some((dir) => fs.existsSync(menuEntryFile(dir)))) {
    if (!theirs) fs.rmSync(entry, { force: true });
    else if (keysOf(now)["Icon"] === APP_ID) return;
    if (!fs.existsSync(icon)) return;
    fs.rmSync(icon);
    return iconsChanged(places.dataHome);
  }
  if (theirs) return;
  const hidden = otherEntry(places, appImage);
  const stands =
    now !== undefined &&
    startsAppImage(now, appImage) &&
    // Of the entries the app writes, only the one it hides has no TryExec.
    hidden ===
      (isMarked(now) &&
        keysOf(now)["NoDisplay"] === "true" &&
        keysOf(now)["TryExec"] === undefined);
  // The icon first, as a desktop reads it when the entry appears, but the
  // entry whether or not the icon could be written.
  try {
    const picture = fs.readFileSync(places.icon);
    if (!fs.existsSync(icon) || !fs.readFileSync(icon).equals(picture)) {
      writeAtomic(icon, picture);
      iconsChanged(places.dataHome);
    }
  } finally {
    if (!stands) writeAtomic(entry, menuEntryText(appImage, hidden));
    else if (!takesLinks(now)) writeAtomic(entry, withLinks(now));
  }
};

// Tells desktops the icon theme's folder changed: they look again only when
// its own time does (Icon Theme spec, "Implementation Notes").
const iconsChanged = (dataHome: string) => {
  const theme = path.join(dataHome, "icons", "hicolor");
  const at = new Date();
  try {
    fs.utimesSync(theme, at, at);
  } catch {
    // Someone else's folder: the icon shows from the next login.
  }
};
