// Which app a system opens magnet links and torrent files with, on systems of
// the test's own: Linux's files in a folder, a registry and macOS's answers in
// memory, each in the words the system itself uses.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, expect, it } from "vitest";
import { defaultsIn, type OpenerHost, opener, REGISTERED, withArroxy } from "../src/opener.ts";

const dirs: Array<string> = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const fresh = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-opens-"));
  dirs.push(d);
  return d;
};
const host = (given: Partial<OpenerHost>): OpenerHost => ({
  platform: "linux",
  packaged: true,
  ownDataFolder: true,
  install: { kind: "appimage", file: "/opt/Arroxy.AppImage" },
  execPath: "/opt/arroxy-app",
  configHome: "/nowhere",
  dataHome: "/nowhere",
  dataDirs: [],
  desktops: "",
  scheme: { is: () => false, take: () => false, leave: () => false },
  reg: async () => undefined,
  open: async () => {},
  ...given,
});

const onLinux = (desktops = "") => {
  const root = fresh();
  const dataHome = path.join(root, "share");
  const configHome = path.join(root, "config");
  const entry = path.join(dataHome, "applications", "com.arroxy.app.desktop");
  fs.mkdirSync(path.dirname(entry), { recursive: true });
  fs.mkdirSync(configHome);
  fs.writeFileSync(entry, `[Desktop Entry]\nName=Arroxy\nExec=/opt/A %U\n`);
  return {
    entry,
    list: path.join(configHome, "mimeapps.list"),
    configHome,
    o: opener(host({ dataHome, configHome, desktops })),
  };
};

it("on Linux a switch puts Arroxy first for that kind alone, and off gives it back to the app that had it, with all else in the list as it was", async () => {
  const { o, list } = onLinux();
  const theirs =
    "# mine\n[Added Associations]\nx-scheme-handler/magnet=a.desktop;\n\n[Default Applications]\ntext/html=web.desktop\nx-scheme-handler/magnet=other.desktop;\n\n[Removed Associations]\nimage/png=b.desktop;\n";
  fs.writeFileSync(list, theirs);
  expect(await o.state()).toEqual({
    magnet: { _tag: "switch", on: false, back: true },
    torrent: { _tag: "switch", on: false, back: true },
  });
  expect(await o.set("magnet", true)).toEqual({ _tag: "switch", on: true, back: true });
  expect(fs.readFileSync(list, "utf8")).toBe(
    theirs
      .replace("magnet=other.desktop;", "magnet=com.arroxy.app.desktop;other.desktop;")
      .replace("magnet=a.desktop;", "magnet=com.arroxy.app.desktop;a.desktop;"),
  );
  expect((await o.state()).torrent).toEqual({ _tag: "switch", on: false, back: true });
  expect(await o.set("magnet", false)).toEqual({ _tag: "switch", on: false, back: true });
  expect(fs.readFileSync(list, "utf8")).toBe(theirs);
});

it("on Linux it starts a list where there is none", async () => {
  const none = onLinux();
  await none.o.set("torrent", true);
  expect(fs.readFileSync(none.list, "utf8")).toBe(
    "[Default Applications]\napplication/x-bittorrent=com.arroxy.app.desktop;\n[Added Associations]\napplication/x-bittorrent=com.arroxy.app.desktop;\n",
  );
  await none.o.set("torrent", false);
  expect(fs.readFileSync(none.list, "utf8")).toBe("[Default Applications]\n[Added Associations]\n");
});

// Windows lets only an administrator make a link.
it.skipIf(process.platform === "win32")(
  "on Linux it follows a list that is a link, and changes a desktop's own list where that decides",
  async () => {
    const own = onLinux("ubuntu:GNOME");
    const gnome = path.join(own.configHome, "gnome-mimeapps.list");
    const all = "[Default Applications]\nx-scheme-handler/magnet=x.desktop;\n";
    fs.writeFileSync(own.list, all);
    const real = path.join(own.configHome, "dotfiles.list");
    fs.writeFileSync(real, "[Default Applications]\nx-scheme-handler/magnet=y.desktop\n");
    fs.symlinkSync(real, gnome);
    await own.o.set("magnet", true);
    expect(fs.lstatSync(gnome).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(real, "utf8")).toContain("magnet=com.arroxy.app.desktop;y.desktop;");
    expect(fs.readFileSync(own.list, "utf8")).toBe(all);
    // Which may not say what else an app opens.
    expect(fs.readFileSync(real, "utf8")).not.toContain("Added");
  },
);

it("where a kind or a group stands twice, each names Arroxy, as the last one counts, and off gives each its own back", () => {
  const twice =
    "[Default Applications]\nt=a;\nt=b;\n[Other]\nt=z;\n[Default Applications]\nt=c;\n[Added Associations]\nt=a;";
  const on = withArroxy(twice, "t", true);
  const us = "com.arroxy.app.desktop";
  expect(on).toBe(
    `[Default Applications]\nt=${us};a;\nt=${us};b;\n[Other]\nt=z;\n[Default Applications]\nt=${us};c;\n[Added Associations]\nt=${us};a;`,
  );
  expect([defaultsIn(twice, "t"), defaultsIn(on, "t")]).toEqual([["c"], [us, "c"]]);
  expect(withArroxy(on, "t", false)).toBe(twice);
});

it.skipIf(process.platform === "win32")(
  "a list that can't be read is left as it is, and one that can keeps who may read it, each byte, and its link to a file not made yet",
  async () => {
    const shut = onLinux();
    // A folder in its place can't be read, by root either.
    fs.mkdirSync(shut.list);
    expect((await shut.o.state()).magnet).toEqual({ _tag: "unsupported", reason: "no_list" });
    await expect(shut.o.set("magnet", true)).rejects.toThrow("can't change what opens");
    expect(fs.readdirSync(shut.configHome)).toEqual(["mimeapps.list"]);
    const own = onLinux();
    const bytes = Buffer.concat([Buffer.from("# caf"), Buffer.from([0xe9, 0x0a])]);
    fs.writeFileSync(own.list, bytes, { mode: 0o600 });
    await own.o.set("magnet", true);
    expect(fs.readFileSync(own.list).subarray(0, bytes.length)).toEqual(bytes);
    expect(fs.statSync(own.list).mode & 0o777).toBe(0o600);
    const away = onLinux();
    const target = path.join(away.configHome, "later.list");
    fs.symlinkSync(target, away.list);
    await away.o.set("magnet", true);
    expect(fs.readFileSync(target, "utf8")).toContain("magnet=com.arroxy.app.desktop;");
  },
);

it("where Arroxy can't be the one, it says why and changes nothing", async () => {
  const noEntry = onLinux();
  fs.writeFileSync(noEntry.entry, "[Desktop Entry]\nName=Arroxy\nExec=/opt/100%%U\n");
  const all = async (h: Partial<OpenerHost>) => {
    const o = opener(host(h));
    await expect(o.set("torrent", true)).rejects.toThrow("can't change what opens");
    await expect(o.choose()).rejects.toThrow("no page");
    return (await o.state()).torrent;
  };
  expect((await noEntry.o.state()).magnet).toEqual({ _tag: "unsupported", reason: "no_entry" });
  await expect(noEntry.o.set("magnet", true)).rejects.toThrow("can't change what opens");
  expect(fs.existsSync(noEntry.list)).toBe(false);
  expect([
    await all({ packaged: false }),
    await all({ ownDataFolder: false }),
    await all({ install: { kind: "flatpak" } }),
    await all({ platform: "win32", install: { kind: "portable", file: "C:\\a.exe" } }),
    await all({ platform: "darwin", install: { kind: "mac_app", homebrew: false } }),
  ]).toEqual([
    { _tag: "unsupported", reason: "checkout" },
    { _tag: "unsupported", reason: "data_folder" },
    { _tag: "by_hand", where: "desktop" },
    { _tag: "unsupported", reason: "portable" },
    { _tag: "by_hand", where: "finder" },
  ]);
});

it("on a Mac the switch takes magnet links and leaves them, and says so when the system keeps another app", async () => {
  let ours = false;
  let keeps = false;
  const { set } = opener(
    host({
      platform: "darwin",
      install: { kind: "mac_app", homebrew: false },
      scheme: {
        is: (s) => s === "magnet" && ours,
        take: () => (ours = !keeps),
        leave: () => !(ours = false),
      },
    }),
  );
  expect([await set("magnet", true), await set("magnet", false)]).toEqual([
    { _tag: "switch", on: true, back: false },
    { _tag: "switch", on: false, back: false },
  ]);
  keeps = true;
  expect(await set("magnet", true)).toEqual({ _tag: "switch", on: false, back: false });
});

it("on Windows nothing is registered before the person asks; then all of it stands before the system's page opens, only the person's choice there counts, and the uninstaller removes each name", async () => {
  const registry = new Map<string, string>();
  const did: Array<string> = [];
  const chosen = new Map<string, string>();
  const o = opener(
    host({
      platform: "win32",
      install: { kind: "installer", winget: false },
      execPath: "C:\\Users\\Jo Ann\\Arroxy.exe",
      reg: async ([verb, key, ...rest]) => {
        if (verb === "query") {
          const id = chosen.get(key!);
          // As `reg query` prints a value.
          return id && `\r\n${key}\r\n    ProgId    REG_SZ    ${id}\r\n\r\n`;
        }
        did.push(key!);
        const name = rest[0] === "/ve" ? "" : rest[1]!;
        registry.set(`${key}|${name}`, rest[rest.indexOf("/d") + 1]!);
        return "done";
      },
      open: async (url) => void did.push(url),
    }),
  );
  expect(await o.state()).toEqual({
    magnet: { _tag: "choose", on: false },
    torrent: { _tag: "choose", on: false },
  });
  expect(did).toEqual([]);
  await o.choose();
  expect(did.at(-1)).toBe("ms-settings:defaultapps?registeredAppUser=Arroxy");
  // As Windows follows them: from the app's name to the command each kind runs.
  const at = (key: string, name = "") => registry.get(`HKCU\\${key}|${name}`)!;
  // Without the kind itself, Windows lists no magnet links to choose for.
  expect(at("Software\\Classes\\magnet", "URL Protocol")).toBe("");
  const capabilities = at("Software\\RegisteredApplications", "Arroxy");
  for (const id of [
    at(`${capabilities}\\URLAssociations`, "magnet"),
    at(`${capabilities}\\FileAssociations`, ".torrent"),
  ])
    expect(at(`Software\\Classes\\${id}\\shell\\open\\command`)).toBe(
      '"C:\\Users\\Jo Ann\\Arroxy.exe" -- "%1"',
    );
  const url = "HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\magnet";
  chosen.set(`${url}\\UserChoice`, "Arroxy.Magnet");
  expect((await o.state()).magnet).toEqual({ _tag: "choose", on: true });
  // A newer Windows' own record of it comes first.
  chosen.set(`${url}\\UserChoiceLatest\\ProgId`, "Other.Magnet");
  expect((await o.state()).magnet).toEqual({ _tag: "choose", on: false });
  const script = fs.readFileSync(
    path.join(import.meta.dirname, "..", "package", "installer.nsh"),
    "utf8",
  );
  const { apps, ...keys } = REGISTERED;
  expect(script).toContain(`DeleteRegValue HKCU "${apps}" "Arroxy"`);
  for (const key of Object.values(keys)) expect(script).toContain(`DeleteRegKey HKCU "${key}"`);
});
