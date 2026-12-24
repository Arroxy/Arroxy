// An AppImage's app-menu entry and its icon, in XDG data folders of the
// test's own: what the setting writes, follows and removes, and what it
// never touches.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";
import { applyMenuEntry, type MenuEntryPlaces } from "../src/menuEntry.ts";

const dirs: Array<string> = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

// The app's own icon, which main.ts gives.
const appIcon = fileURLToPath(new URL("../assets/icon.png", import.meta.url));

// A user's data folder and a system's, empty.
const placesOf = (
  prefix = "arroxy menu ",
): MenuEntryPlaces & { readonly entry: string; readonly icon512: string } => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(root);
  const dataHome = path.join(root, "home", ".local", "share");
  return {
    dataHome,
    dataDirs: [path.join(root, "usr", "share")],
    icon: appIcon,
    // Where the Desktop Entry and Icon Theme specs have desktops look for
    // `com.arroxy.app`, the id the notifications' hint names.
    entry: path.join(dataHome, "applications", "com.arroxy.app.desktop"),
    icon512: path.join(dataHome, "icons", "hicolor", "512x512", "apps", "com.arroxy.app.png"),
  };
};

// An entry's main group, by key.
const keys = (file: string) =>
  Object.fromEntries(
    fs
      .readFileSync(file, "utf8")
      .split("\n")
      .filter((l) => l.includes("="))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
  );

const write = (file: string, text: string | Buffer) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

const appImage = "/home/jo ann/Apps/Arroxy-1.0.0.AppImage";

it("on, an AppImage gets an app-menu entry that starts its file, hides once the file is gone and names the app's notifications, with the app's icon in hicolor's folder for its size", () => {
  const p = placesOf();
  applyMenuEntry(p, appImage, true);
  const icon = fs.readFileSync(p.icon512);
  expect({
    entry: keys(p.entry),
    // A PNG's size, from its IHDR chunk.
    size: [icon.readUInt32BE(16), icon.readUInt32BE(20)],
    sameIcon: icon.equals(fs.readFileSync(appIcon)),
  }).toEqual({
    entry: {
      Type: "Application",
      Name: "Arroxy",
      // Quoted as the Desktop Entry spec's Exec key quotes a word.
      Exec: '"/home/jo ann/Apps/Arroxy-1.0.0.AppImage"',
      TryExec: appImage,
      Terminal: "false",
      Icon: "com.arroxy.app",
      StartupWMClass: "com.arroxy.app",
      Categories: "Network;",
      "X-Arroxy-Written": "true",
    },
    size: [512, 512],
    sameIcon: true,
  });
});

it("a start from the AppImage at a new path, as after a move or an update's rename, points the entry at the new file", () => {
  const p = placesOf();
  applyMenuEntry(p, appImage, true);
  const moved = "/home/jo ann/Applications/Arroxy-1.1.0.AppImage";
  applyMenuEntry(p, moved, true);
  expect({
    ...keys(p.entry),
    entries: fs.readdirSync(path.dirname(p.entry)),
  }).toMatchObject({
    Exec: `"${moved}"`,
    TryExec: moved,
    entries: ["com.arroxy.app.desktop"],
  });
});

it("off removes the entry and the icon the app wrote, and nothing beside them", () => {
  const p = placesOf();
  const mine = path.join(p.dataHome, "applications", "my-editor.desktop");
  const theirIcon = path.join(path.dirname(p.icon512), "my-editor.png");
  write(mine, "[Desktop Entry]\nType=Application\nName=Editor\nExec=editor\n");
  write(theirIcon, "png");
  applyMenuEntry(p, appImage, true);
  applyMenuEntry(p, appImage, false);
  expect({
    entry: fs.existsSync(p.entry),
    icon: fs.existsSync(p.icon512),
    left: [fs.existsSync(mine), fs.existsSync(theirIcon)],
  }).toEqual({ entry: false, icon: false, left: [true, true] });
});

// Rows by whose entry it is: the user's own has no mark of the app's.
it.each([
  { name: "there before the app's first start", before: true, icon: "arroxy-mine", left: false },
  { name: "put in place of the app's", before: false, icon: "arroxy-mine", left: false },
  {
    name: "put in place of the app's, using its icon",
    before: false,
    icon: "com.arroxy.app",
    left: true,
  },
])(
  "an entry of the user's own at the entry's path stays as it is with the setting on and off, and off takes only an icon it doesn't use: one $name",
  (row) => {
    const p = placesOf();
    const theirs = `[Desktop Entry]\nType=Application\nName=My Arroxy\nExec=arroxy-wrapper\nIcon=${row.icon}\n`;
    if (row.before) write(p.entry, theirs);
    applyMenuEntry(p, appImage, true);
    if (!row.before) write(p.entry, theirs);
    applyMenuEntry(p, appImage, true);
    const on = fs.readFileSync(p.entry, "utf8");
    applyMenuEntry(p, appImage, false);
    expect({ on, off: fs.readFileSync(p.entry, "utf8"), icon: fs.existsSync(p.icon512) }).toEqual({
      on: theirs,
      off: theirs,
      icon: row.left,
    });
  },
);

it("what the user changed in the app's entry stays at the next start, until the AppImage moves", () => {
  const places = placesOf();
  // As where the user's XDG_DATA_DIRS lists their own data folder too.
  const p = { ...places, dataDirs: [...places.dataDirs, places.dataHome] };
  applyMenuEntry(p, appImage, true);
  const mine = fs.readFileSync(p.entry, "utf8").replace(/^Name=.*$/m, "Name=Downloads");
  fs.writeFileSync(p.entry, mine);
  applyMenuEntry(p, appImage, true);
  expect(fs.readFileSync(p.entry, "utf8")).toBe(mine);
  applyMenuEntry(p, "/opt/Arroxy.AppImage", true);
  expect(keys(p.entry)).toMatchObject({ Name: "Arroxy", TryExec: "/opt/Arroxy.AppImage" });
});

it.runIf(process.platform !== "win32")(
  "off takes away the entry the install script wrote for its AppImage too, and the one old Arroxy's script wrote goes with it on or off",
  () => {
    const p = placesOf("arroxy-menu-");
    // As scripts/install.sh writes it, which quotes nothing.
    const own = path.join(p.dataHome, "arroxy", "Arroxy.AppImage");
    const script = `[Desktop Entry]\nType=Application\nName=Arroxy\nExec=${own} %U\nIcon=arroxy\nStartupWMClass=com.arroxy.app\n`;
    write(p.entry, script);
    // As version 0.7.4's script wrote it.
    const old = path.join(p.dataHome, "applications", "arroxy.desktop");
    const oldScript = script.replace(/^StartupWMClass=.*\n/m, "");
    write(old, oldScript);
    applyMenuEntry(p, own, true);
    const on = { entry: fs.readFileSync(p.entry, "utf8"), old: fs.existsSync(old) };
    write(old, oldScript);
    applyMenuEntry(p, own, false);
    const off = { entry: fs.existsSync(p.entry), old: fs.existsSync(old) };
    expect({ on, off }).toEqual({
      on: { entry: script, old: false },
      off: { entry: false, old: false },
    });
  },
);

it("where the icon can't be written the entry still is, and off takes it away", () => {
  const p = placesOf();
  // A file where the icons' folder should be.
  write(path.join(p.dataHome, "icons"), "");
  expect(() => applyMenuEntry(p, appImage, true)).toThrow(/EEXIST|ENOTDIR/);
  const on = fs.existsSync(p.entry);
  applyMenuEntry(p, appImage, false);
  expect({ on, off: fs.existsSync(p.entry) }).toEqual({ on: true, off: false });
});

// Hand-written, modeled on the entries AppImage integrations write:
// AppImageLauncher's `appimagekit_<md5>-<name>.desktop` (libappimage's
// desktop integration, which names the file in Exec and TryExec) in the
// user's folder, and a system-wide one as an administrator might add.
const launcher = {
  file: "appimagekit_5d7a1c0e-Arroxy.desktop",
  text: `[Desktop Entry]\nType=Application\nName=Arroxy\nExec="${appImage}" %U\nIcon=appimagekit_5d7a1c0e_com.arroxy.app\n`,
};
it.each([
  { name: "AppImageLauncher's in the user's folder, by its Exec line", in: "home", ...launcher },
  {
    name: "a system-wide one, by its TryExec",
    in: "system",
    file: "arroxy.desktop",
    text: `[Desktop Entry]\nType=Application\nName=Arroxy\nTryExec=${appImage}\nExec=arroxy-start\n`,
  },
])(
  "another integration's entry that starts this AppImage keeps the app's own out of the menu, which still names its notifications, and once it is gone the app's own shows: $name",
  (row) => {
    const p = placesOf();
    const other = path.join(
      row.in === "home" ? p.dataHome : p.dataDirs[0]!,
      "applications",
      row.file,
    );
    write(other, row.text);
    // Another AppImage's hides nothing.
    write(
      path.join(p.dataHome, "applications", "other.desktop"),
      launcher.text.replaceAll(appImage, `${appImage}.old`),
    );
    applyMenuEntry(p, appImage, true);
    const beside = keys(p.entry);
    fs.rmSync(other);
    applyMenuEntry(p, appImage, true);
    const alone = keys(p.entry);
    expect([beside, alone].map((k) => [k["NoDisplay"], k["Icon"]])).toEqual([
      ["true", "com.arroxy.app"],
      [undefined, "com.arroxy.app"],
    ]);
  },
);

it("a system-wide entry under the app's own name is the one in the menu: the app adds none, which would replace it, and takes its own away", () => {
  const p = placesOf();
  applyMenuEntry(p, appImage, true);
  write(path.join(p.dataDirs[0]!, "applications", "com.arroxy.app.desktop"), launcher.text);
  applyMenuEntry(p, appImage, true);
  expect(fs.existsSync(p.entry)).toBe(false);
});
