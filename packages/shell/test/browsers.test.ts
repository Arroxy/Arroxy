// What tells each browser where Arroxy is, with a home, a data folder and a
// registry of the test's own.  The browser host is a stand-in that says how it
// was started.

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { userDataFolder } from "@arroxy/os/dataFolder";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { buildLauncher } from "../launcher/build.ts";
import { applyBrowsers, type BrowsersHost, retireBrowsers } from "../src/browsers.ts";

const windows = process.platform === "win32";
const remove = (dir: string) =>
  fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10 });
const dirs: Array<string> = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await remove(d);
});
const built = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy launcher "));
const launcher = path.join(built, "arroxy.exe");
beforeAll(() => (windows ? buildLauncher(launcher) : undefined));
afterAll(() => remove(built));

// An app on `platform` in folders a shell or cmd.exe would misread unquoted,
// with browsers that have run there: the folders in `seen`.
const setup = (platform: NodeJS.Platform, seen: ReadonlyArray<string> = []) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy it's (&) 100%PATH% Олена "));
  dirs.push(home);
  for (const s of seen) fs.mkdirSync(path.join(home, s), { recursive: true });
  const entry = path.join(home, "browser host.mjs");
  fs.writeFileSync(
    entry,
    "const told = Object.keys(process.env).filter((k) => /^(NODE|ELECTRON|ARROXY)_/i.test(k)).sort(); console.log(JSON.stringify({ told, data: process.env.ARROXY_DATA }))",
  );
  const env = {};
  const dataFolder = userDataFolder(platform, env, home);
  const keys = new Map<string, string>();
  const host: BrowsersHost = {
    packaged: true,
    install: { kind: "none" },
    runtime: process.execPath,
    entry,
    launcher,
    dataFolder,
    folder: path.join(dataFolder, "shell"),
    env,
    home,
    platform,
    extensions: { host: "com.arroxy.test", chrome: ["abc"], firefox: ["a@b.c"] },
    registry: {
      set: async (k, v) => void keys.set(k, v),
      remove: async (k) => void keys.delete(k),
    },
  };
  // Every file under the home that names the host, by its path there.
  const named = () =>
    fs
      .readdirSync(home, { recursive: true, encoding: "utf8" })
      .map((f) => f.replaceAll("\\", "/"))
      .filter((f) => f.endsWith("com.arroxy.test.json"))
      .sort();
  const read = (f: string) => JSON.parse(fs.readFileSync(path.join(home, f), "utf8"));
  return { home, host, dataFolder, keys, named, read };
};

it("the program a browser is told of runs the browser host whatever the folders are called, with nothing of the browser's own that would change how it starts", async () => {
  const { host, keys, read, dataFolder, home } = setup(
    process.platform,
    windows ? [] : [".mozilla", "Library/Application Support/Firefox"],
  );
  await applyBrowsers(host, true);
  const file = windows
    ? path.relative(home, keys.get("Software\\Mozilla\\NativeMessagingHosts\\com.arroxy.test")!)
    : process.platform === "darwin"
      ? "Library/Application Support/Mozilla/NativeMessagingHosts/com.arroxy.test.json"
      : ".mozilla/native-messaging-hosts/com.arroxy.test.json";
  const run = spawnSync(read(file).path, [file, "a@b.c"], {
    encoding: "utf8",
    env: {
      ...process.env,
      NODE_OPTIONS: "--require=/nowhere.js",
      ELECTRON_NO_ASAR: "1",
      ARROXY_DATA: "/another",
      ARROXY_COMMAND: "/another\nNODE_EXTRA_CA_CERTS=/nowhere",
    },
  });
  expect({ stderr: run.stderr, said: JSON.parse(run.stdout || "null") }).toEqual({
    stderr: "",
    said: { told: ["ARROXY_DATA", "ELECTRON_RUN_AS_NODE"], data: dataFolder },
  });
});

it.skipIf(windows)(
  "each browser that has run here is told in the folder it reads, one that hasn't gets no folder, and turned off none is told any more",
  async () => {
    const linux = setup("linux", [
      // Firefox's profiles since 147; it still reads hosts from `~/.mozilla`.
      ".config/mozilla",
      ".config/google-chrome",
      ".librewolf",
      "elsewhere",
    ]);
    // A person's own link to another browser's folder is left as it is.
    const link = path.join(linux.home, ".librewolf", "native-messaging-hosts");
    fs.symlinkSync(path.join(linux.home, "elsewhere"), link);
    await applyBrowsers(linux.host, true);
    const mac = setup("darwin", ["Library/Application Support/BraveSoftware/Brave-Browser"]);
    await applyBrowsers(mac.host, true);
    const told = { linux: linux.named(), mac: mac.named() };
    const [firefox, chrome] = [...linux.named()].reverse().map(linux.read);
    await applyBrowsers(linux.host, false);
    await applyBrowsers(linux.host);
    expect({
      told,
      firefox: firefox.allowed_extensions,
      chrome: chrome.allowed_origins,
      chromium: fs.existsSync(path.join(linux.home, ".config/chromium")),
      off: linux.named(),
      launcher: fs.existsSync(firefox.path),
    }).toEqual({
      told: {
        linux: [
          ".config/google-chrome/NativeMessagingHosts/com.arroxy.test.json",
          ".mozilla/native-messaging-hosts/com.arroxy.test.json",
        ],
        // Brave reads Chrome's folder on macOS.
        mac: [
          "Library/Application Support/Google/Chrome/NativeMessagingHosts/com.arroxy.test.json",
        ],
      },
      firefox: ["a@b.c"],
      chrome: ["chrome-extension://abc/"],
      chromium: false,
      off: [],
      launcher: false,
    });
  },
);

it.runIf(windows)(
  "on Windows the registry names Arroxy to each family of browsers, and an uninstall leaves no key and no launcher",
  async () => {
    const { host, keys } = setup("win32");
    await applyBrowsers(host, true);
    const names = [...keys.keys()].sort();
    const program = JSON.parse(fs.readFileSync([...keys.values()][0]!, "utf8")).path;
    await retireBrowsers(host);
    expect({ names, left: [...keys.keys()], launcher: fs.existsSync(program) }).toEqual({
      names: ["Google\\Chrome", "LibreWolf", "Mozilla"].map(
        (b) => `Software\\${b}\\NativeMessagingHosts\\com.arroxy.test`,
      ),
      left: [],
      launcher: false,
    });
  },
);
